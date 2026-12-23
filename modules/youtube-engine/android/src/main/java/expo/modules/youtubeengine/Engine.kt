package expo.modules.youtubeengine

import android.util.Log
import expo.modules.kotlin.Promise
import kotlinx.coroutines.CancellationException
import okhttp3.OkHttpClient
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.AudioTrackType
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger
import java.io.File

internal val AUDIO_ITAG_PREFERENCE = listOf(140, 141, 139, 251, 250, 249)

internal data class AudioStreamCandidate(
  val itag: Int,
  val mimeType: String?,
  val averageBitrate: Int,
  val isUrl: Boolean,
  val hasContent: Boolean,
  val isOriginalOrUntagged: Boolean,
)

internal fun selectBestAudioIndex(candidates: List<AudioStreamCandidate>): Int? {
  if (candidates.isEmpty()) return null
  val indexed = candidates.withIndex().toList()
  // Never fall back to non-URL/manifest streams (DASH XML) — passing a manifest
  // body as a media URL fails immediately on both ExoPlayer and Cast receivers.
  val direct = indexed.filter { it.value.isUrl && it.value.hasContent }
  if (direct.isEmpty()) return null
  val preferredTrack = direct.filter { it.value.isOriginalOrUntagged }.ifEmpty { direct }
  for (itag in AUDIO_ITAG_PREFERENCE) {
    preferredTrack.firstOrNull { it.value.itag == itag }?.let { return it.index }
  }
  val mp4Best = preferredTrack
    .filter { (it.value.mimeType ?: "").lowercase().startsWith("audio/mp4") }
    .maxByOrNull { it.value.averageBitrate }
  if (mp4Best != null) return mp4Best.index
  return preferredTrack.maxByOrNull { it.value.averageBitrate }?.index
}

private val STREAM_EXPIRE_PARAM_RE = Regex("""(?:[?&])expire=(\d{9,12})(?:&|$)""")
internal const val DEFAULT_STREAM_TTL_MS = 30 * 60 * 1000L
internal const val MAX_STREAM_TTL_MS = 2 * 60 * 60 * 1000L

/**
 * Computes the stream URL's real expiration timestamp in epoch milliseconds.
 *
 * Reads YouTube's signed `expire=<unixSeconds>` query parameter whenever
 * present, capped at [MAX_STREAM_TTL_MS] so cached URLs never go stale over
 * long listening sessions. Returns `0L` if the URL is already expired, and
 * falls back to [DEFAULT_STREAM_TTL_MS] when no `expire` param is present.
 */
internal fun parseStreamExpiryMillis(
  url: String,
  nowMs: Long = System.currentTimeMillis(),
): Long {
  val match = STREAM_EXPIRE_PARAM_RE.find(url)
  val expireSeconds = match?.groupValues?.getOrNull(1)?.toLongOrNull()
    ?: return nowMs + DEFAULT_STREAM_TTL_MS
  val expireMs = expireSeconds * 1000L
  if (expireMs <= nowMs) return 0L
  return minOf(expireMs, nowMs + MAX_STREAM_TTL_MS)
}

/**
 * The stream's average bitrate in BITS per second.
 *
 * NewPipe reports a stream's average bitrate in KILOBITS per second (its itag
 * table says "128" for the 128 kbps AAC stream), while the codec chip states
 * bits per second — so the conversion happens HERE, at the boundary that owns
 * the units. A rate that was not scaled reads as "0 kbps" on the panel, which
 * is exactly the kind of wrong-but-plausible number this repo refuses to show.
 *
 * A stream that reports NO rate (0, or NewPipe's unknown -1) reports none:
 * the chip then names the codec alone and never invents a number.
 */
internal fun audioBitrateBitsPerSecond(averageBitrateKbps: Int): Long? =
  if (averageBitrateKbps > 0) averageBitrateKbps.toLong() * 1000L else null

object Engine {
  private const val TAG = "YoutubeEngine"
  private const val ERROR_CODE = "ERR_YOUTUBE_ENGINE"

  /**
   * The badge (innertube) client's timeouts, in seconds.
   *
   * The badge path is the only source of explicit ratings, so when YouTube
   * stops answering it the search degrades to NewPipe — and NewPipe's ratings
   * are unknown. A slow dead client must not hold the app hostage while it
   * times out, so these are short.
   */
  internal const val BADGE_CONNECT_TIMEOUT_SECONDS = 5L
  internal const val BADGE_READ_TIMEOUT_SECONDS = 8L
  internal const val BADGE_CALL_TIMEOUT_SECONDS = 15L

  /**
   * The NewPipe transport's timeouts, in seconds.
   *
   * This transport also carries the playback resolution (`StreamInfo.getInfo`
   * makes two to three sequential requests), and a resolution that used to
   * succeed on a slow link must not start failing: so these stay generous,
   * with a hard overall call timeout so a stalled socket can never pin a
   * worker thread indefinitely.
   */
  internal const val DOWNLOADER_CONNECT_TIMEOUT_SECONDS = 10L
  internal const val DOWNLOADER_READ_TIMEOUT_SECONDS = 20L
  internal const val DOWNLOADER_CALL_TIMEOUT_SECONDS = 30L

  /**
   * The fallback search's own deadline, in seconds.
   *
   * The transport is generous (playback needs it), so the deadline lives on
   * the fallback path alone: the degraded search gives up instead of holding
   * the app hostage.
   */
  internal const val FALLBACK_SEARCH_TIMEOUT_SECONDS = 10L

  @Volatile private var initialized = false

  private val threadCounter = AtomicInteger(0)

  /**
   * The engine's own threads.
   *
   * Every `AsyncFunction` body runs on ONE HandlerThread that the whole app
   * shares ("expo.modules.AsyncFunctionQueue"), so a blocking network call
   * there stalls every other native call for as long as it takes. The engine
   * runs its network work on a pool of its own instead: a rotten client
   * version can then only ever delay the engine itself.
   *
   * Four threads, so concurrent search, related-track discovery, stream
   * pre-fetching and playback resolution never block each other.
   */
  private val engineExecutor: ExecutorService = Executors.newFixedThreadPool(4) { runnable ->
    Thread(runnable, "youtube-engine-${threadCounter.incrementAndGet()}").apply {
      isDaemon = true
    }
  }

  /**
   * Dedicated pool for fast innertube search/artist/playlist browse calls so
   * opening a playlist or running search can never queue behind slow NewPipe
   * stream extractions or background prefetches.
   */
  private val browseExecutor: ExecutorService = Executors.newFixedThreadPool(4) { runnable ->
    Thread(runnable, "youtube-engine-browse-${threadCounter.incrementAndGet()}").apply {
      isDaemon = true
    }
  }

  private data class CachedRelated(
    val tracks: List<Map<String, Any?>>,
    val expiresAtMs: Long,
  )

  private const val RELATED_CACHE_LIMIT = 50
  private const val RELATED_CACHE_TTL_MS = 10 * 60 * 1000L

  private val relatedCacheLock = Any()
  private val relatedFromStreamCache = object : LinkedHashMap<String, CachedRelated>(64, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedRelated>?): Boolean =
      size > RELATED_CACHE_LIMIT
  }

  /**
   * The thread the fallback search runs on.
   *
   * The fallback is bounded by a deadline, so it may not sit on an engine
   * thread that a playback resolution is using — and it may not be able to
   * block one either.
   */
  private val fallbackExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "youtube-engine-fallback").apply {
      isDaemon = true
    }
  }

  /**
   * The thread the ARTWORK work runs on.
   *
   * The blur is a heavy, blocking job — a download, a decode, a blur and a
   * JPEG write — and it may sit on neither Expo's shared async queue (that
   * would stall every other native call) nor an engine thread (the wall's
   * music must never wait for a wallpaper). One thread of its own, and the
   * artwork jobs queue behind each other instead of competing.
   */
  private val artworkExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "youtube-engine-artwork").apply {
      isDaemon = true
    }
  }

  /**
   * The badge client, tuned for a search that must fail fast.
   *
   * The badge path is the only source of explicit ratings, so when YouTube
   * stops answering it the search degrades to NewPipe — and NewPipe's ratings
   * are unknown. A slow dead client must not hold the app hostage while it
   * times out, so the timeouts are short.
   */
  private val badgeClient: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(BADGE_CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    .readTimeout(BADGE_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    .callTimeout(BADGE_CALL_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    .retryOnConnectionFailure(true)
    .build()

  /**
   * The artwork client's timeouts, in seconds.
   *
   * The stage's tint is a nicety, not a contract: a slow thumbnail must not
   * hold an engine thread (and with it a playback resolution) for long, so
   * these are short and the tint simply falls back to the accent token.
   */
  internal const val ARTWORK_CONNECT_TIMEOUT_SECONDS = 5L
  internal const val ARTWORK_READ_TIMEOUT_SECONDS = 8L

  /**
   * The client that fetches the artwork.
   *
   * Its own client, not the badge one: the artwork is a different host and a
   * different job, and a stalled thumbnail must not spend the badge
   * client's budget.
   */
  private val artworkClient: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(ARTWORK_CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    .readTimeout(ARTWORK_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    .build()

  private fun ensureInit() {
    if (initialized) return
    synchronized(this) {
      if (!initialized) {
        NewPipe.init(NewPipeDownloader())
        initialized = true
      }
    }
  }

  /**
   * The fail-closed fallback mapping.
   *
   * NewPipe exposes no explicit badge, so every track on this path has an
   * UNKNOWN rating (`explicit = null`) — the family-safe filter then hides
   * them instead of guessing. Pure, so the contract is unit-testable.
   */
  fun mapFallbackTracks(items: List<StreamInfoItem>): List<Map<String, Any?>> =
    items.map { it.toFallbackTrack() }

  /**
   * The whole fallback answer: the tracks plus the "ratings unknown" flag.
   */
  fun fallbackResult(items: List<StreamInfoItem>): Map<String, Any?> = mapOf(
    "tracks" to mapFallbackTracks(items),
    "explicitKnown" to false,
    "topArtist" to null,
    "artists" to emptyList<Any>(),
    "albums" to emptyList<Any>(),
    "playlists" to emptyList<Any>()
  )

  private fun StreamInfoItem.toFallbackTrack(): Map<String, Any?> = mapOf(
    "id" to youtubeId(),
    "title" to name,
    "artist" to (uploaderName ?: ""),
    "album" to "",
    "durationSeconds" to duration.coerceAtLeast(0L),
    "artworkUrl" to thumbnails.firstOrNull()?.url,
    // Ratings UNKNOWN on this path — kids fail closed.
    "explicit" to null,
    "source" to "youtube_music"
  )

  private fun StreamInfoItem.youtubeId(): String =
    url.substringAfter("v=", "").substringBefore("&")

  /**
   * Runs a blocking engine call on the engine's own thread and settles the
   * promise there.
   *
   * The promise is settled on the engine thread, so Expo's shared queue is
   * free again the moment this returns — the network call never sits on it.
   *
   * The promise ALWAYS settles. A failure is a rejected promise, a
   * cancellation is a rejected promise, and so is an `Error`: an `Error` is a
   * bug, not a search failure, so it is rethrown (the crash semantics stay)
   * — but only after the rejection, because a promise nobody settles hangs
   * the caller forever.
   */
  internal fun onEngineThread(promise: Promise, block: () -> Any?) =
    runOnPool(engineExecutor, promise, block)

  internal fun onBrowseThread(promise: Promise, block: () -> Any?) =
    runOnPool(browseExecutor, promise, block)

  private fun runOnPool(executor: ExecutorService, promise: Promise, block: () -> Any?) {
    try {
      executor.execute {
        try {
          promise.resolve(block())
        } catch (cancellation: CancellationException) {
          promise.reject(ERROR_CODE, "youtube_engine_cancelled", cancellation)
        } catch (error: Exception) {
          promise.reject(ERROR_CODE, "youtube_engine_failed", error)
        } catch (error: Throwable) {
          promise.reject(ERROR_CODE, "youtube_engine_failed", error)
          throw error
        }
      }
    } catch (rejected: RejectedExecutionException) {
      promise.reject(ERROR_CODE, "youtube_engine_rejected", rejected)
    }
  }

  /**
   * Searches YouTube Music for tracks, off Expo's shared async queue and
   * isolated from stream resolution threads.
   */
  fun searchAsync(query: String, limit: Int, promise: Promise) =
    onBrowseThread(promise) { search(query, limit) }

  /**
   * Resolves an audio stream, off Expo's shared async queue.
   */
  fun resolveAudioAsync(id: String, promise: Promise) =
    onEngineThread(promise) { resolveAudio(id) }

  /**
   * Loads related tracks, off Expo's shared async queue.
   */
  fun relatedAsync(id: String, promise: Promise) =
    onEngineThread(promise) { related(id) }

  /**
   * Fetches a YouTube Music artist profile (top songs, albums, singles, playlists,
   * related artists) on the browse pool so it never blocks behind stream resolution.
   */
  fun browseArtistAsync(browseId: String, promise: Promise) =
    onBrowseThread(promise) { browseArtist(browseId) }

  /**
   * Fetches a YouTube Music album or playlist tracklist on the browse pool so
   * opening a playlist never stalls behind stream resolution or prefetching.
   */
  fun browseCollectionAsync(browseId: String, promise: Promise) =
    onBrowseThread(promise) { browseCollection(browseId) }

  /**
   * Reads the artwork's own colours, off Expo's shared async queue and off
   * the playback/search engine threads so thumbnail fetches never compete
   * with stream resolution.
   */
  fun artworkColorsAsync(url: String, promise: Promise) {
    try {
      artworkExecutor.execute {
        try {
          promise.resolve(artworkColors(url))
        } catch (_: Throwable) {
          promise.resolve(mapOf("dominant" to null, "vibrant" to null))
        }
      }
    } catch (_: RejectedExecutionException) {
      promise.resolve(mapOf("dominant" to null, "vibrant" to null))
    }
  }

  /**
   * The blurred artwork at [url], off Expo's shared async queue.
   *
   * The promise is ALWAYS settled, and it is settled with a VALUE: a failure
   * answers with null and never with a rejection, because the blur is an
   * enhancement — the app falls back to the unblurred artwork under the tint
   * scrim, and a backdrop that failed must not take the music down with it.
   */
  fun artworkBlurredAsync(url: String, radius: Int, cacheDir: File, promise: Promise) {
    try {
      artworkExecutor.execute {
        promise.resolve(ArtworkColors.blurred(url, radius, artworkClient, cacheDir))
      }
    } catch (rejected: RejectedExecutionException) {
      promise.resolve(null)
    }
  }

  /**
   * The dominant and vibrant colours of the artwork at [url].
   *
   * `{ dominant, vibrant }` — either may be null. The extraction never
   * throws and never invents a colour: a failure answers with two nulls and
   * the app falls back to its accent token.
   *
   * The artwork thumbnails are PUBLIC (they are the same URLs the cover
   * image is loaded from), so the signed-stream rule does not apply here —
   * but the no-logging discipline still does: the URL and the bytes never
   * reach logcat.
   */
  fun artworkColors(url: String): Map<String, Any?> {
    val colors = ArtworkColors.extract(url, artworkClient)
    return mapOf(
      "dominant" to colors["dominant"],
      "vibrant" to colors["vibrant"]
    )
  }

  /**
   * Searches YouTube Music for tracks.
   *
   * Returns `{ tracks, explicitKnown }`. The badge path (innertube) is
   * authoritative for ratings; when it fails, NewPipe still answers the search
   * but the ratings are unknown (`explicit` is null, `explicitKnown` false).
   */
  fun search(query: String, limit: Int): Map<String, Any?> {
    ensureInit()
    val rich = try {
      MusicSearch.searchRich(query, limit, badgeClient)
    } catch (cancellation: CancellationException) {
      // A cancellation is not a search failure — it must not be swallowed.
      throw cancellation
    } catch (error: Exception) {
      // Reason/status only: no body, no URL, no query string, no token.
      Log.w(TAG, "innertube search failed: ${MusicSearch.reasonFor(error)}")
      null
    }
    val richTracks = rich?.get("tracks") as? List<*>
    val richArtists = rich?.get("artists") as? List<*>
    val richAlbums = rich?.get("albums") as? List<*>
    val richPlaylists = rich?.get("playlists") as? List<*>
    if (
      rich != null &&
      (
        !richTracks.isNullOrEmpty() ||
          rich["topArtist"] != null ||
          !richArtists.isNullOrEmpty() ||
          !richAlbums.isNullOrEmpty() ||
          !richPlaylists.isNullOrEmpty()
      )
    ) {
      return rich
    }
    val fallback = try {
      searchViaNewPipe(query, limit)
    } catch (cancellation: CancellationException) {
      throw cancellation
    } catch (error: Exception) {
      Log.w(TAG, "newpipe search failed: ${reasonFor(error)}")
      emptyList()
    }
    return fallbackResult(fallback)
  }

  fun browseArtist(browseId: String): Map<String, Any?> {
    ensureInit()
    return MusicBrowse.browseArtist(browseId, badgeClient)
  }

  fun browseCollection(browseId: String): Map<String, Any?> {
    ensureInit()
    return MusicBrowse.browseCollection(browseId, badgeClient)
  }

  /**
   * The degraded search: NewPipe, on a deadline.
   *
   * The transport is generous because the playback resolution needs it, so
   * the deadline lives HERE — on the fallback path alone. The caller waits
   * at most [FALLBACK_SEARCH_TIMEOUT_SECONDS] for the degraded answer and
   * gets an empty one after that, instead of waiting out the transport's
   * own (much longer) timeouts.
   */
  private fun searchViaNewPipe(query: String, limit: Int): List<StreamInfoItem> {
    val task = fallbackExecutor.submit(
      Callable<List<StreamInfoItem>> {
        // A previous timeout may have left an interrupt behind; drop it, so
        // it cannot fail this search.
        Thread.interrupted()
        val extractor = ServiceList.YouTube.getSearchExtractor(query)
        extractor.fetchPage()
        extractor.initialPage.items
          .filterIsInstance<StreamInfoItem>()
          .filter { it.youtubeId().length == 11 }
          .take(limit.coerceIn(1, 25))
      }
    )
    return try {
      task.get(FALLBACK_SEARCH_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    } catch (timeout: TimeoutException) {
      // The degraded search gives up rather than holding the app hostage.
      task.cancel(true)
      Log.w(TAG, "newpipe search timed out")
      emptyList()
    } catch (interrupted: InterruptedException) {
      task.cancel(true)
      Thread.currentThread().interrupt()
      throw interrupted
    } catch (failure: ExecutionException) {
      val cause = failure.cause
      if (cause is Exception) throw cause
      throw RuntimeException(cause ?: failure)
    }
  }

  /**
   * A log-safe reason for a failure.
   *
   * Only our own reasons (a status token such as `innertube_search_http_403`)
   * are echoed; anything else is reduced to the exception's type, so no body,
   * URL, query string or token can reach logcat.
   */
  private fun reasonFor(error: Exception): String {
    val message = error.message
    if (message != null && message.startsWith(MusicSearch.REASON_PREFIX)) return message
    return "search_failed_" + error.javaClass.simpleName.lowercase()
  }

  private fun pickAudio(streams: List<AudioStream>): AudioStream? {
    val candidates = streams.map { stream ->
      val url = stream.content.orEmpty().ifBlank {
        @Suppress("DEPRECATION")
        stream.url.orEmpty()
      }.trim()
      val isHttpUrl = url.startsWith("https://", ignoreCase = true) ||
        url.startsWith("http://", ignoreCase = true)
      AudioStreamCandidate(
        itag = stream.itag,
        mimeType = stream.format?.mimeType,
        averageBitrate = stream.averageBitrate,
        isUrl = stream.isUrl && isHttpUrl,
        hasContent = isHttpUrl,
        isOriginalOrUntagged = stream.audioTrackType == null ||
          stream.audioTrackType == AudioTrackType.ORIGINAL,
      )
    }
    return selectBestAudioIndex(candidates)?.let { streams[it] }
  }

  private fun mapRelated(info: StreamInfo): List<Map<String, Any?>> =
    info.relatedStreams
      .filterIsInstance<StreamInfoItem>()
      .map { it.toFallbackTrack() }
      .filter { (it["id"] as? String).orEmpty().length == 11 }
      .take(25)

  private fun cacheRelated(id: String, tracks: List<Map<String, Any?>>) {
    if (tracks.isEmpty()) return
    synchronized(relatedCacheLock) {
      relatedFromStreamCache[id] = CachedRelated(
        tracks = tracks,
        expiresAtMs = System.currentTimeMillis() + RELATED_CACHE_TTL_MS,
      )
    }
  }

  private fun getCachedRelated(id: String): List<Map<String, Any?>>? {
    val now = System.currentTimeMillis()
    synchronized(relatedCacheLock) {
      val entry = relatedFromStreamCache[id] ?: return null
      if (entry.expiresAtMs <= now) {
        relatedFromStreamCache.remove(id)
        return null
      }
      return entry.tracks
    }
  }

  fun related(id: String): List<Map<String, Any?>> {
    ensureInit()
    getCachedRelated(id)?.let { return it }
    val info = StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=$id")
    val tracks = mapRelated(info)
    cacheRelated(id, tracks)
    return tracks
  }

  /**
   * Resolves one track's playable audio stream.
   *
   * Also populates [relatedFromStreamCache] from the same [StreamInfo] payload
   * so the Now Playing "More Like This" shelf does not trigger a second
   * duplicate YouTube extraction for the same video.
   */
  fun resolveAudio(id: String): Map<String, Any?> {
    ensureInit()
    val info = StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=$id")
    cacheRelated(id, mapRelated(info))
    val chosen = pickAudio(info.audioStreams)
      ?: throw IllegalStateException("no_audio_stream")
    val resolvedUrl = chosen.content.orEmpty().ifBlank {
      @Suppress("DEPRECATION")
      chosen.url.orEmpty()
    }.trim()
    if (resolvedUrl.isBlank()) throw IllegalStateException("no_audio_stream")
    return mapOf(
      "url" to resolvedUrl,
      "mimeType" to (chosen.format?.mimeType ?: "audio/mp4").substringBefore(";").trim(),
      "contentLength" to null,
      "durationSeconds" to info.duration.takeIf { it >= 0L },
      "expiresAt" to parseStreamExpiryMillis(resolvedUrl),
      "bitrate" to audioBitrateBitsPerSecond(chosen.averageBitrate),
      "codec" to chosen.codec
    )
  }
}

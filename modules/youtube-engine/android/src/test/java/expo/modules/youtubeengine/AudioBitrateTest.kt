package expo.modules.youtubeengine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The stream bitrate's UNITS.
 *
 * The Now Playing screen's codec chip states the stream's real rate ("AAC ·
 * 128 kbps"), and the rate comes from the audio stream the engine picked.
 * NewPipe reports that stream's average bitrate in KILOBITS per second — its
 * itag table says "128" for the 128 kbps AAC stream — while the chip states
 * BITS per second.
 *
 * So the conversion happens ONCE, at the boundary that owns the units (the
 * engine), and this test pins it: a rate that was not scaled came out as
 * "0 kbps" on the panel, which is exactly the kind of wrong-but-plausible
 * number this repo refuses to show.
 *
 * A stream that reports NO rate (0, or NewPipe's unknown -1) reports none:
 * the chip then names the codec alone and never invents a number.
 */
class AudioBitrateTest {

  @Test
  fun `the itag table's kbps become bits per second`() {
    // the 128 kbps AAC stream (itag 140) and the 160 kbps Opus one (itag 251)
    assertEquals(128000L, audioBitrateBitsPerSecond(128))
    assertEquals(160000L, audioBitrateBitsPerSecond(160))
    assertEquals(50000L, audioBitrateBitsPerSecond(50))
  }

  @Test
  fun `a stream with no rate reports none`() {
    assertNull(audioBitrateBitsPerSecond(0))
    assertNull(audioBitrateBitsPerSecond(-1))
  }

  @Test
  fun `the whole kbps range stays inside a Long`() {
    assertEquals(256000L, audioBitrateBitsPerSecond(256))
  }

  @Test
  fun `selectBestAudioIndex prefers Cast-compatible M4A over Opus and skips non-URL or dubbed streams`() {
    val candidates = listOf(
      AudioStreamCandidate(itag = 251, mimeType = "audio/webm", averageBitrate = 160, isUrl = true, hasContent = true, isOriginalOrUntagged = true),
      AudioStreamCandidate(itag = 140, mimeType = "audio/mp4", averageBitrate = 128, isUrl = false, hasContent = true, isOriginalOrUntagged = true),
      AudioStreamCandidate(itag = 140, mimeType = "audio/mp4", averageBitrate = 128, isUrl = true, hasContent = true, isOriginalOrUntagged = false),
      AudioStreamCandidate(itag = 139, mimeType = "audio/mp4", averageBitrate = 48, isUrl = true, hasContent = true, isOriginalOrUntagged = true),
    )
    assertEquals(3, selectBestAudioIndex(candidates))

    val mp4Fallback = listOf(
      AudioStreamCandidate(itag = 251, mimeType = "audio/webm", averageBitrate = 160, isUrl = true, hasContent = true, isOriginalOrUntagged = true),
      AudioStreamCandidate(itag = 140, mimeType = "audio/mp4", averageBitrate = 128, isUrl = true, hasContent = true, isOriginalOrUntagged = true),
    )
    assertEquals(1, selectBestAudioIndex(mp4Fallback))

    val customMp4 = listOf(
      AudioStreamCandidate(itag = 999, mimeType = "audio/webm", averageBitrate = 192, isUrl = true, hasContent = true, isOriginalOrUntagged = true),
      AudioStreamCandidate(itag = 998, mimeType = "audio/mp4", averageBitrate = 128, isUrl = true, hasContent = true, isOriginalOrUntagged = true),
    )
    assertEquals(1, selectBestAudioIndex(customMp4))

    // Never fall back to non-URL manifest bodies (e.g. DASH XML)
    val manifestOnly = listOf(
      AudioStreamCandidate(itag = 140, mimeType = "audio/mp4", averageBitrate = 128, isUrl = false, hasContent = true, isOriginalOrUntagged = true),
    )
    assertNull(selectBestAudioIndex(manifestOnly))
  }

  @Test
  fun `parseStreamExpiryMillis reads real expire query param and caps TTL`() {
    val now = 1_700_000_000_000L
    // 45 minutes in the future -> respected verbatim
    val expireSec = (now / 1000L) + 45 * 60
    assertEquals(
      expireSec * 1000L,
      parseStreamExpiryMillis("https://rr1.googlevideo.com/videoplayback?itag=140&expire=$expireSec&ip=1.2.3.4", now)
    )
    // 8 hours in the future -> capped at MAX_STREAM_TTL_MS (2 hours)
    val farExpireSec = (now / 1000L) + 8 * 60 * 60
    assertEquals(
      now + MAX_STREAM_TTL_MS,
      parseStreamExpiryMillis("https://rr1.googlevideo.com/videoplayback?expire=$farExpireSec", now)
    )
    // Already expired -> 0L (never cached)
    val pastExpireSec = (now / 1000L) - 60
    assertEquals(
      0L,
      parseStreamExpiryMillis("https://rr1.googlevideo.com/videoplayback?expire=$pastExpireSec", now)
    )
    // Missing expire param -> DEFAULT_STREAM_TTL_MS (30 min)
    assertEquals(
      now + DEFAULT_STREAM_TTL_MS,
      parseStreamExpiryMillis("https://rr1.googlevideo.com/videoplayback?itag=140", now)
    )
  }
}

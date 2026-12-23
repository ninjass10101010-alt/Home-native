import React from "react";
import { Directory, File, Paths } from "expo-file-system";
import { AudioModule, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import type { AudioPlayer } from "expo-audio";
import {
  invalidateAudioCache,
  prefetchAudio,
  resolveAudio,
  subscribeStreamFormat,
  type StreamFormat,
} from "../../modules/youtube-engine";
import { useAuth } from "../state/AuthProvider";
import { verifyParentPin } from "../api/auth";
import {
  addTrackToPlaylist as addTrackToPlaylistEntry,
  appendHistory,
  createCustomPlaylist as createCustomPlaylistEntry,
  deleteCustomPlaylist as deleteCustomPlaylistEntry,
  DOWNLOAD_CAP_BYTES,
  isTrackLiked,
  loadCustomPlaylists,
  loadDenylist,
  loadDownloads,
  loadHistory,
  loadLikedTracks,
  loadMusicSettings,
  removeDownloadEntry,
  removeTrackFromPlaylist as removeTrackFromPlaylistEntry,
  saveCustomPlaylists,
  saveDenylist,
  saveDownloads,
  saveLikedTracks,
  saveMusicSettings,
  toggleLikedTrack,
  totalDownloadBytes,
  upsertDownload,
  type MusicSettings,
} from "./library";
import {
  clearUpcoming,
  createQueue,
  cycleRepeat,
  insertNext,
  moveInQueue,
  nextIndex,
  previousIndex,
  removeAt,
  toggleShuffle,
} from "./queue";
import {
  findVisibleIndex,
  isContentHidden,
  normalizeTerm,
  visibleTracks,
  type ContentPolicy,
} from "./explicit";
import type { DenyEntry, DownloadEntry, FamilyPlaylist, MediaTrack, QueueState, RepeatMode } from "./types";

/**
 * The downloads directory — resolved LAZILY, not at module load.
 * `Paths.document` throws on web (expo-file-system is native-only), and a
 * module-scope read of it broke the whole app tree on the web preview
 * (the music provider is mounted in the root layout, so the throw took the
 * entire wall down — including the paint audit's web probe).
 */
export function musicDir(): string {
  try {
    return `${Paths.document.uri}music/`;
  } catch {
    return "";
  }
}

export interface PlaybackValue {
  current: MediaTrack | null;
  queue: MediaTrack[];
  index: number;
  playing: boolean;
  position: number;
  duration: number;
  buffering: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  error: string | null;
  downloads: DownloadEntry[];
  downloadBytes: number;
  history: MediaTrack[];
  settings: MusicSettings;
  /**
   * The family's own deny-list, as stored.
   *
   * The terms are kept AS TYPED (for display); the POLICY below carries them
   * normalized, so the rule matches the way the family expects.
   */
  denylist: DenyEntry[];
  /**
   * The role-aware CONTENT policy the viewer is under RIGHT NOW.
   *
   * The provider owns it (it knows who is watching, what the family setting
   * says and what the family has blocked) and every surface reads it from
   * here, so the rule can never drift between the queue, the history, the
   * downloads tray and the chrome.
   */
  policy: ContentPolicy;
  /**
   * The stream the engine resolved LAST — the codec chip's truth.
   *
   * It carries the track's own id, so the chip may only speak for the track
   * that is playing: a resolution belonging to another track is ignored.
   * It is null until something has resolved, and the chip then says nothing
   * rather than guessing.
   */
  streamFormat: StreamFormat | null;
  /** The local audio player (expo-audio). Exposed for volume control. */
  player: AudioPlayer;
  play: (track: MediaTrack, queue?: MediaTrack[]) => Promise<void>;
  playQueueAt: (tracks: MediaTrack[], index: number) => Promise<void>;
  toggle: () => void;
  next: () => Promise<void>;
  /**
   * The cast transport's queue step.
   *
   * It moves `index` through the SAME visibility gate as `next`, and returns
   * the track the receiver should load — WITHOUT touching expo-audio. Local
   * playback must stay out of the cast path: the sound is on the TV, not on
   * the tablet.
   */
  advanceForCast: (auto: boolean) => MediaTrack | null;
  /**
   * The cast transport's backward queue step.
   *
   * Mirrors `previous`'s queue semantics through the SAME visibility gate,
   * returns the track the receiver should load, and NEVER touches expo-audio.
   */
  previousForCast: () => MediaTrack | null;
  /**
   * Installs the live cast session's loader as the destination for every
   * start path, or clears it (`null`) when no session is live.
   *
   * While it is installed, `play`, `playQueueAt`, `next`, `previous` and the
   * auto-advance all hand the track to the receiver and NEVER touch
   * expo-audio. Installing it also stops whatever the local player was doing,
   * so a session that goes live mid-track leaves no local sound behind.
   */
  setCastSink: (sink: ((track: MediaTrack) => Promise<void>) | null) => void;
  /**
   * Stops the tablet's own player, unconditionally.
   *
   * The cast connect path calls this directly instead of `toggle`: `toggle`
   * routes through the live cast sink once a session exists, so using it to
   * silence local audio would reload the track on the receiver.
   */
  pauseLocal: () => void;
  /**
   * Adds `track` to "Recently played".
   *
   * The local start path records automatically; a cast load cannot (the
   * tablet never plays it), so CastProvider calls this after a successful
   * receiver load. The store's merge keeps one row per track.
   */
  recordHistory: (track: MediaTrack) => Promise<void>;
  /**
   * Points the local player at `track` WITHOUT starting it.
   *
   * Casting A then B leaves the local player holding A; after Stop, Play
   * would resume A under B's title. The cast provider calls this when a
   * session ends so the local transport is parked on the track the family
   * was last casting, paused at zero.
   */
  parkLocal: (track: MediaTrack) => Promise<void>;
  previous: () => Promise<void>;
  seek: (seconds: number) => Promise<void>;
  setRepeat: (mode: RepeatMode) => void;
  cycleRepeatMode: () => void;
  toggleShuffleMode: () => void;
  addToQueue: (track: MediaTrack) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (from: number, to: number) => void;
  downloadCurrent: () => Promise<void>;
  removeDownload: (id: string) => Promise<void>;
  setExplicitFilter: (enabled: boolean) => void;
  /** Adds a term to the family's deny-list (persisted; live at once). */
  addDenied: (term: string) => Promise<void>;
  /** Removes every entry whose term matches (persisted; live at once). */
  removeDenied: (term: string) => Promise<void>;
  /** Stops playback (local + cast), clears current + queue, drops lock-screen. */
  stopAndClear: () => void;
  /** Whether a parent has entered their PIN in Music during the current viewer window. */
  musicParentUnlocked?: boolean;
  /** Verifies a parent PIN with the server and unlocks explicit music controls in memory. */
  unlockMusicParent?: (pin: string) => Promise<void>;
  /** Immediately re-locks Music back to kid-safe filtered mode. */
  lockMusicParent?: () => void;
  /** Liked tracks visible under the current viewer policy. */
  likedTracks?: MediaTrack[];
  /** Custom household playlists (with tracks filtered under the viewer policy). */
  playlists?: FamilyPlaylist[];
  /** Epoch ms when the active sleep timer pauses playback (null = off). */
  sleepTimerEndsAt?: number | null;
  /** Inserts a track immediately after the currently playing item. */
  playNext?: (track: MediaTrack) => void;
  /** Clears upcoming tracks while keeping the currently playing track. */
  clearQueue?: () => void;
  /** Sets/clears the sleep timer (in minutes; null turns off). */
  setSleepTimer?: (minutes: number | null) => void;
  /** Checks whether `trackId` is currently liked (and visible). */
  isLiked?: (trackId: string) => boolean;
  /** Toggles like status for a track (fail-closed if hidden when adding). */
  toggleLike?: (track: MediaTrack) => void;
  /** Creates a custom household playlist (optionally seeded with visible tracks). */
  createPlaylist?: (name: string, emoji?: string, initialTracks?: MediaTrack[]) => void;
  /** Deletes a custom household playlist by id. */
  deletePlaylist?: (playlistId: string) => void;
  /** Appends a visible track to a custom playlist. */
  addTrackToPlaylist?: (playlistId: string, track: MediaTrack) => void;
  /** Removes a track from a custom playlist. */
  removeTrackFromPlaylist?: (playlistId: string, trackId: string) => void;
  /** Installs/clears Cast pause callback so sleep timer can pause active casts. */
  setCastPause?: (fn: (() => Promise<void>) | null) => void;
}

export type PlaybackCoreValue = Omit<PlaybackValue, "position">;

const Ctx = React.createContext<PlaybackValue | null>(null);
const CoreCtx = React.createContext<PlaybackCoreValue | null>(null);
const PositionCtx = React.createContext<number>(0);

function localFileFor(id: string): File {
  return new File(musicDir(), `${id}.m4a`);
}

/**
 * Resolve the playable URL on-device. Retries once after evicting the cache
 * so an expired or broken cached URL never stalls playback. Engine failures
 * surface as the stable JS-land code `resolve_failed`.
 */
async function resolveStreamUrl(
  id: string,
  options: { retry?: boolean } = {}
): Promise<string> {
  const allowRetry = options.retry !== false;
  try {
    const resolved = await resolveAudio(id);
    if (typeof resolved?.url === "string" && resolved.url.length > 0) {
      return resolved.url;
    }
  } catch {
    if (!allowRetry) throw new Error("resolve_failed");
  }
  if (!allowRetry) throw new Error("resolve_failed");
  try {
    if (typeof invalidateAudioCache === "function") {
      invalidateAudioCache(id);
    }
    const retried = await resolveAudio(id);
    if (typeof retried?.url === "string" && retried.url.length > 0) {
      return retried.url;
    }
  } catch {
    throw new Error("resolve_failed");
  }
  throw new Error("resolve_failed");
}

export function PlaybackProvider({ children }: { children: React.ReactNode }) {
  const player = useAudioPlayer();
  const status = useAudioPlayerStatus(player);

  /**
   * WHO IS WATCHING.
   *
   * The viewer comes from the auth layer (the AuthProvider sits ABOVE this
   * one in `app/_layout.tsx`), so the explicit policy is role-aware: a parent
   * sees everything, and every other role — a kid, a pet, and a signed-out
   * guest — FAILS CLOSED. See `src/music/explicit.ts`.
   *
   * The parent's flag comes from the CAPABILITY role (`role`), never from the
   * cached display profile (`member`): the device may remember a parent while
   * no live session confirmed it, and a stale cached parent must not unlock
   * explicit content or the family's blocked artists.
   */
  /**
   * MUSIC EXPLICIT POLICY — ACTION-LEVEL PARENT PIN.
   *
   * Because profile switching across all members is PIN-free, Music defaults
   * to kid-safe filtered (`isParent = false`) for EVERY profile — including a
   * parent session — until a parent verifies their PIN directly inside Music.
   *
   * Scoping the in-memory unlock to `${role ?? "guest"}\u0000${member?.name ?? ""}`
   * means any profile switch, sign-out, or idle warning re-locks Music
   * immediately without storing any PIN on disk.
   */
  const { role, member, sessionWarn } = useAuth();
  const viewerScope = `${role ?? "guest"}\u0000${member?.name ?? ""}`;
  const [unlockedScope, setUnlockedScope] = React.useState<string | null>(null);
  const musicParentUnlocked = unlockedScope === viewerScope && !sessionWarn;
  const isParent = musicParentUnlocked;

  const unlockMusicParent = React.useCallback(
    async (pin: string) => {
      await verifyParentPin(pin);
      setUnlockedScope(viewerScope);
    },
    [viewerScope]
  );

  const lockMusicParent = React.useCallback(() => {
    setUnlockedScope(null);
  }, []);

  const [queue, setQueue] = React.useState<QueueState>(() => createQueue([], -1));
  const [error, setError] = React.useState<string | null>(null);
  const [downloads, setDownloads] = React.useState<DownloadEntry[]>([]);
  const [history, setHistory] = React.useState<MediaTrack[]>([]);
  const [denylist, setDenylist] = React.useState<DenyEntry[]>([]);
  const [rawLikedTracks, setRawLikedTracks] = React.useState<MediaTrack[]>([]);
  const [likedLoaded, setLikedLoaded] = React.useState(false);
  const [rawPlaylists, setRawPlaylists] = React.useState<FamilyPlaylist[]>([]);
  const [playlistsLoaded, setPlaylistsLoaded] = React.useState(false);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = React.useState<number | null>(null);
  const sleepTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const castPauseRef = React.useRef<(() => Promise<void>) | null>(null);
  /**
   * The stream the engine resolved last.
   *
   * The engine module is the ONE place that knows it (the local playback and
   * the cast load both resolve through it), and this provider mirrors it into
   * state so the Now Playing screen can label the stream it is playing.
   */
  const [streamFormat, setStreamFormat] = React.useState<StreamFormat | null>(null);
  const [settings, setSettings] = React.useState<MusicSettings>({
    repeat: "off",
    shuffle: false,
    explicitFilter: true,
  });
  const playerRef = React.useRef(player);
  /**
   * The live cast session's track loader.
   *
   * It is a REF, not state: the transport callbacks read it at the moment
   * they run, and installing one must not re-render the whole music tree.
   */
  const castSinkRef = React.useRef<((track: MediaTrack) => Promise<void>) | null>(null);
  /**
   * The queue as it stands RIGHT NOW.
   *
   * The viewer-change effect below runs when the POLICY changes, which may
   * be long after the queue was last written — so it reads the queue from
   * here instead of from the render that changed the policy. It is read
   * inside that effect, never during render.
   */
  const queueRef = React.useRef(queue);
  /**
   * The auto-advance effect's view of "a start is in flight".
   *
   * An effect must read the LATEST committed value at the moment it runs, so
   * this is a REF — but it is written from an EFFECT (never during render)
   * and it is never touched by the callbacks the provider hands out.
   */
  const startingRef = React.useRef(false);
  /** Monotonic token so stale in-flight starts/resolves cannot overwrite newer ones or resume after Stop. */
  const startTokenRef = React.useRef(0);
  /**
   * The track whose finish the auto-advance has already handled.
   *
   * The auto-advance effect owns it: it writes it there and in the start
   * bookkeeping below — never in a callback the provider hands out.
   */
  const finishedRef = React.useRef<string | null>(null);
  /**
   * Latched when a `didJustFinish: true` edge is consumed and only cleared
   * once ExoPlayer reports `didJustFinish: false` again.
   *
   * Without this latch, a 0ms cached resolve flips `start.inFlight` back to
   * false and bumps `start.seq` (clearing `finishedRef`) BEFORE native emits
   * the new track's `didJustFinish: false`, causing the transport to skip
   * tracks or race through a playlist.
   */
  const awaitingFinishResetRef = React.useRef(false);
  /** Bounded consecutive auto-skip counter so an unplayable song does not stall a playlist. */
  const consecutiveFailuresRef = React.useRef(0);
  /** Track id already given a single cache-busted reload after an ExoPlayer runtime error. */
  const retriedErrorTrackRef = React.useRef<string | null>(null);
  /**
   * Latched when a non-null `status.error` is handled and cleared only when
   * ExoPlayer clears `status.error` back to null on the next source load.
   * Prevents a single error from cascading through multiple tracks before
   * native emits the new source's reset status.
   */
  const awaitingErrorResetRef = React.useRef(false);
  /** `${start.seq}:${trackId}` already handled by the ExoPlayer error-recovery effect. */
  const handledErrorSeqRef = React.useRef<string | null>(null);
  const policyRef = React.useRef<ContentPolicy>({ isParent: false, filterOn: true, denied: [] });
  const goToRef = React.useRef<
    ((index: number, options?: { autoAdvance?: boolean }) => Promise<void>) | null
  >(null);
  /**
   * The START bookkeeping, in state.
   *
   * Two facts the auto-advance needs, and neither of them may live in a ref
   * the render-visible callbacks touch:
   *
   * - `inFlight`: a track start is running (the stream is being resolved).
   *   The finish flag that is still on screen then belongs to the PREVIOUS
   *   track, so the transport must not roll forward while a start is in
   *   flight.
   * - `seq`: every start bumps it, so the "this finish was already handled"
   *   memory can be cleared on EVERY start — the same track may finish
   *   again (repeat one), and the next track's finish must not be swallowed
   *   by the previous one's key.
   */
  const [start, setStart] = React.useState({ seq: 0, inFlight: false });
  /**
   * Whether the family's own list has been READ from the store yet.
   *
   * The persist effect is gated on it: until the store has answered, the
   * list in state may still be empty, and writing that back would wipe what
   * the family already blocked.
   */
  const [denylistLoaded, setDenylistLoaded] = React.useState(false);

  // The filter FAILS CLOSED: only an explicit `false` turns it off, so a
  // persisted payload written before the key existed can never disable the
  // family filter.
  //
  // The policy carries the family's own list NORMALIZED, so a term added a
  // moment ago applies at once — no restart, no reload.
  const policy = React.useMemo<ContentPolicy>(
    () => ({
      isParent,
      filterOn: settings.explicitFilter !== false,
      denied: denylist.map((entry) => normalizeTerm(entry.term)),
    }),
    [isParent, settings.explicitFilter, denylist]
  );

  const current = queue.index >= 0 ? queue.tracks[queue.index] ?? null : null;
  const position = status?.currentTime ?? 0;
  const duration = status?.duration ?? current?.durationSeconds ?? 0;
  const playing = !!status?.playing;

  React.useEffect(() => { playerRef.current = player; }, [player]);
  React.useEffect(() => { queueRef.current = queue; }, [queue]);
  React.useEffect(() => { policyRef.current = policy; }, [policy]);
  React.useEffect(() => {
    if (playing) {
      consecutiveFailuresRef.current = 0;
      retriedErrorTrackRef.current = null;
      handledErrorSeqRef.current = null;
    }
  }, [playing]);

  /**
   * Pre-resolve the next visible track in the queue in the background so
   * pressing Next or auto-advancing starts audio playback instantaneously.
   *
   * Skipped while casting (Cast always invalidates the cache for a fresh URL)
   * and bounded to 1 track ahead so signed stream URLs stay fresh and YouTube
   * extraction traffic remains gentle.
   */
  React.useEffect(() => {
    if (castSinkRef.current) return;
    if (queue.index < 0 || queue.tracks.length <= 1) return;
    if (typeof prefetchAudio !== "function") return;
    const downloadedIds = new Set(downloads.map((d) => d.id));
    let cursor = queue.index;
    let count = 0;
    const seen = new Set<string>();
    while (count < 1) {
      const candidateIdx = findVisibleIndex(
        queue.tracks,
        cursor + 1,
        policy,
        1,
        queue.repeat === "all"
      );
      if (candidateIdx < 0 || candidateIdx === queue.index) break;
      const candidate = queue.tracks[candidateIdx];
      if (!candidate || seen.has(candidate.id)) break;
      seen.add(candidate.id);
      cursor = candidateIdx;
      count += 1;
      if (!downloadedIds.has(candidate.id)) {
        void prefetchAudio(candidate.id);
      }
    }
  }, [queue.tracks, queue.index, queue.repeat, policy, downloads]);

  /**
   * THE LAST RESOLUTION, mirrored into state.
   *
   * The engine module remembers the stream it resolved (with the track's own
   * id), and the Now Playing screen reads it from here. The subscription is
   * the only way the chip can learn about a stream that resolved AFTER the
   * screen mounted — a resolution is a network round trip, and the panel is
   * already on screen when it lands.
   */
  React.useEffect(() => subscribeStreamFormat(setStreamFormat), []);

  React.useEffect(() => {
    void AudioModule.setAudioModeAsync({
      shouldPlayInBackground: true,
      interruptionMode: "doNotMix",
      playsInSilentMode: true,
    }).catch(() => {});
    // The family's own list is read with the other stores. It MERGES into the
    // list as it stands: a term the parent added before the store answered
    // is kept — and it wins over the stored copy of the SAME term, because
    // the parent typed it a moment ago — so it is never lost and never
    // written twice.
    void loadDenylist().then((blocked) => {
      setDenylist((prev) => {
        const kept = blocked.filter(
          (entry) => !prev.some((early) => normalizeTerm(early.term) === normalizeTerm(entry.term))
        );
        return [...kept, ...prev];
      });
      setDenylistLoaded(true);
    });
    void Promise.all([
      loadDownloads(),
      loadMusicSettings(),
      loadHistory(),
      loadLikedTracks(),
      loadCustomPlaylists(),
    ]).then(([list, saved, recent, liked, savedPlaylists]) => {
      setDownloads(list);
      setSettings(saved);
      setHistory(recent);
      setRawLikedTracks((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        return [...prev, ...liked.filter((t) => !seen.has(t.id))];
      });
      setLikedLoaded(true);
      setRawPlaylists((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...savedPlaylists.filter((p) => !seen.has(p.id))];
      });
      setPlaylistsLoaded(true);
      setQueue((q) => ({ ...q, repeat: saved.repeat, shuffle: saved.shuffle }));
    });
  }, []);

  /**
   * The family's own list is PERSISTED from here, not from the callbacks.
   *
   * The callbacks only change the state; the write happens in an effect, so
   * it is gated on `denylistLoaded` — the initial empty state can never wipe
   * what the family already blocked, and a term added before the store
   * answered is written out together with the stored terms.
   */
  React.useEffect(() => {
    if (!denylistLoaded) return;
    void saveDenylist(denylist);
  }, [denylist, denylistLoaded]);

  React.useEffect(() => {
    if (!likedLoaded) return;
    void saveLikedTracks(rawLikedTracks);
  }, [rawLikedTracks, likedLoaded]);

  React.useEffect(() => {
    if (!playlistsLoaded) return;
    void saveCustomPlaylists(rawPlaylists);
  }, [rawPlaylists, playlistsLoaded]);

  React.useEffect(() => {
    return () => {
      if (sleepTimerRef.current) {
        clearTimeout(sleepTimerRef.current);
        sleepTimerRef.current = null;
      }
    };
  }, []);

  const persistSettings = React.useCallback((next: MusicSettings) => {
    setSettings(next);
    void saveMusicSettings(next);
  }, []);

  /**
   * THE VIEWER CHANGED (a parent signed out and a kid signed in, the family
   * toggled the filter, or a term was blocked): the queue the new viewer may
   * not see is DROPPED, and a current track the new viewer may not see STOPS
   * the playback.
   *
   * This is the reachable hole the search-results filter could not close: a
   * parent queues an explicit track, the kid signs in, and the track must
   * not keep playing with its title on the wall, in the MiniPlayer, in the
   * queue list or in "Recently played".
   *
   * The SAME policy object carries both rules, so a track the family blocked
   * is dropped and stopped exactly like a badged one.
   *
   * The queue is read from a REF — the effect runs when the POLICY changes,
   * which may be long after the queue itself was last written, so it needs
   * the queue as it stands RIGHT NOW, not the one the render that changed
   * the policy happened to hold. The ref is read here, inside an effect, and
   * never during render.
   */
  React.useEffect(() => {
    const state = queueRef.current;
    const currentTrack = state.index >= 0 ? state.tracks[state.index] : undefined;
    const hiddenCurrent = !!currentTrack && isContentHidden(currentTrack, policy);
    const tracks = visibleTracks(state.tracks, policy);
    const baseTracks = visibleTracks(state.baseTracks, policy);
    const index = hiddenCurrent
      ? -1
      : currentTrack
        ? tracks.findIndex((track) => track.id === currentTrack.id)
        : state.index;
    const changed =
      hiddenCurrent ||
      tracks.length !== state.tracks.length ||
      baseTracks.length !== state.baseTracks.length ||
      index !== state.index;
    if (!changed) return;
    if (hiddenCurrent) {
      // Stop the sound AND clear the lock screen: the title must not survive
      // on the panel (or on the lock screen) for a viewer who may not see it.
      playerRef.current.pause();
      playerRef.current.setActiveForLockScreen?.(false);
    }
    setQueue({ ...state, tracks, baseTracks, index });
  }, [policy]);

  /**
   * Installs/clears the cast sink. Stable by design: CastProvider puts it in
   * an effect's dependency list, and a changing identity would make that
   * effect churn. Installing a sink stops the local player at once.
   */
  const setCastSink = React.useCallback(
    (sink: ((track: MediaTrack) => Promise<void>) | null) => {
      castSinkRef.current = sink;
      if (sink) {
        // Installing a sink means the receiver owns the sound: stop the local
        // player AND drop its lock-screen session, so the system Play action
        // cannot resume tablet audio mid-cast.
        playerRef.current.pause();
        playerRef.current.setActiveForLockScreen?.(false);
      }
    },
    []
  );

  const setCastPause = React.useCallback((fn: (() => Promise<void>) | null) => {
    castPauseRef.current = fn;
  }, []);

  const pauseLocal = React.useCallback(() => {
    playerRef.current.pause();
  }, []);

  const recordHistory = React.useCallback(async (track: MediaTrack) => {
    try {
      setHistory(await appendHistory(track));
    } catch {
      // History is a convenience: a store failure must neither fail the
      // start nor read as a playback error.
    }
  }, []);

  const parkLocal = React.useCallback(
    async (track: MediaTrack) => {
      const token = ++startTokenRef.current;
      // Fail closed on the way OUT too: a track the viewer may not see is
      // never loaded, even paused. Silence the tablet and drop the lock
      // screen instead.
      if (isContentHidden(track, policy)) {
        try {
          playerRef.current.pause();
          playerRef.current.setActiveForLockScreen?.(false);
        } catch {
          // A native throw must not escape into the cast teardown path.
        }
        return;
      }
      let source: { uri: string };
      try {
        const local = localFileFor(track.id);
        source = local.exists
          ? { uri: local.uri }
          : { uri: await resolveStreamUrl(track.id, { retry: false }) };
      } catch (e) {
        if (token !== startTokenRef.current) return;
        setError(e instanceof Error ? e.message : "play_failed");
        return;
      }
      if (token !== startTokenRef.current) return;
      try {
        playerRef.current.replace(source);
        playerRef.current.setActiveForLockScreen?.(false);
      } catch {
        // The cast teardown that parks is fire-and-forget: a native player
        // throw must neither reject it nor read as "Couldn't stop casting."
      }
      if (token !== startTokenRef.current) return;
      try {
        await playerRef.current.seekTo(0);
      } catch {
        // The replace already reset the playhead; a seek failure must not fake
        // a playback error on a player that is deliberately silent.
      }
    },
    [policy]
  );

  const startTrack = React.useCallback(
    async (track: MediaTrack, options?: { autoAdvance?: boolean }) => {
      const token = ++startTokenRef.current;
      // A start is IN FLIGHT from here on: the finish flag that is still on
      // the screen belongs to the PREVIOUS track, so the transport must not
      // roll forward while the stream is being resolved.
      //
      // The bookkeeping is STATE, not a ref — the callbacks the provider
      // hands out never touch a ref, and the auto-advance effect reads the
      // committed value through its own ref view (see below).
      setStart((s) => ({ seq: s.seq + 1, inFlight: true }));
      setError(null);
      try {
        const sink = castSinkRef.current;
        if (sink) {
          // A cast session is live: the sound is on the receiver, so the
          // local player is never replaced, started or given lock-screen
          // metadata. Every start path funnels through here.
          await sink(track);
          if (token !== startTokenRef.current) return;
        } else {
          const local = localFileFor(track.id);
          const source = local.exists
            ? { uri: local.uri }
            : { uri: await resolveStreamUrl(track.id) };

          if (token !== startTokenRef.current) return;

          // A cast session may have gone live while the stream was resolving
          // (the resolve is the only await on this path). The receiver owns
          // the sound now, so hand it the track and never start the tablet's
          // player under the new session.
          const lateSink = castSinkRef.current;
          if (lateSink) {
            await lateSink(track);
            if (token !== startTokenRef.current) return;
          } else {
            player.replace(source);
            player.play();
            player.setActiveForLockScreen?.(true, {
              title: track.title,
              artist: track.artist,
              albumTitle: track.album,
              artworkUrl: track.artworkUrl ?? undefined,
            });
            void recordHistory(track);
          }
        }
      } catch (e) {
        if (token !== startTokenRef.current) return;
        setError(e instanceof Error ? e.message : "play_failed");
        if (options?.autoAdvance && !castSinkRef.current && consecutiveFailuresRef.current < 3) {
          const latest = queueRef.current;
          if (latest.tracks.length > 1) {
            const nextIdx = nextIndex(latest, { auto: true });
            const targetIdx =
              nextIdx >= 0
                ? findVisibleIndex(
                    latest.tracks,
                    nextIdx,
                    policyRef.current,
                    1,
                    latest.repeat === "all"
                  )
                : -1;
            if (targetIdx >= 0 && targetIdx !== latest.index) {
              consecutiveFailuresRef.current += 1;
              queueMicrotask(() => {
                if (token === startTokenRef.current) {
                  void goToRef.current?.(targetIdx, { autoAdvance: true });
                }
              });
            }
          }
        }
      } finally {
        if (token === startTokenRef.current) {
          setStart((s) => (s.inFlight ? { ...s, inFlight: false } : s));
        }
      }
    },
    [player, recordHistory]
  );

  const play = React.useCallback(
    async (track: MediaTrack, tracks?: MediaTrack[]) => {
      // Fail closed: a track the viewer may not see never plays, and it
      // never joins the queue the transport walks.
      if (isContentHidden(track, policy)) return;
      const source = tracks && tracks.length > 0 ? tracks : [track];
      const list = visibleTracks(source, policy);
      if (list.length === 0) return;
      const index = Math.max(0, list.findIndex((item) => item.id === track.id));
      consecutiveFailuresRef.current = 0;
      retriedErrorTrackRef.current = null;
      handledErrorSeqRef.current = null;
      const nextQueue = createQueue(list, index, settings.repeat);
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      await startTrack(list[index] ?? track);
    },
    [policy, settings.repeat, startTrack]
  );

  const playQueueAt = React.useCallback(
    async (tracks: MediaTrack[], index: number) => {
      const target = tracks[index];
      if (!target) return;
      // Fail closed: the row the caller picked is played only when the
      // viewer may see it.
      if (isContentHidden(target, policy)) return;
      const list = visibleTracks(tracks, policy);
      if (list.length === 0) return;
      const safe = Math.max(0, list.findIndex((track) => track.id === target.id));
      consecutiveFailuresRef.current = 0;
      retriedErrorTrackRef.current = null;
      handledErrorSeqRef.current = null;
      const nextQueue = createQueue(list, safe, settings.repeat);
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      await startTrack(list[safe]);
    },
    [policy, settings.repeat, startTrack]
  );

  const goTo = React.useCallback(
    async (index: number, options?: { autoAdvance?: boolean }) => {
      if (index < 0) return;
      const latest = queueRef.current;
      // The transport SKIPS what the viewer may not see.
      const target = findVisibleIndex(latest.tracks, index, policy, 1, false);
      if (target < 0) return;
      const track = latest.tracks[target];
      if (!track) return;
      if (!options?.autoAdvance) {
        consecutiveFailuresRef.current = 0;
        retriedErrorTrackRef.current = null;
        handledErrorSeqRef.current = null;
      }
      const nextQueue = { ...latest, index: target };
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      await startTrack(track, options);
    },
    [policy, startTrack]
  );

  React.useEffect(() => {
    goToRef.current = goTo;
  }, [goTo]);

  const next = React.useCallback(async () => {
    if (queue.tracks.length === 0) return;
    const index = nextIndex(queue);
    if (index === queue.index) {
      // A manual "next" at the end (or in repeat-one) restarts the current
      // track. While casting, that restart happens ON the receiver.
      const sink = castSinkRef.current;
      if (sink) {
        const track = queue.tracks[queue.index];
        if (track) await sink(track);
        return;
      }
      await player.seekTo(0);
      player.play();
      return;
    }
    const target = findVisibleIndex(queue.tracks, index, policy, 1, queue.repeat === "all");
    if (target < 0) {
      player.pause();
      return;
    }
    await goTo(target);
  }, [goTo, player, policy, queue]);

  /**
   * The cast-safe step: choose the next visible track and move the queue's
   * index, but NEVER start local audio. The caller (CastProvider) loads the
   * returned track on the receiver.
   *
   * It mirrors `next`'s semantics exactly:
   * - repeat-one with `auto` stays on the same index (the same track is
   *   loaded again on the receiver);
   * - a repeat-off queue at the end: an AUTO advance returns null (nothing
   *   to advance to), while a MANUAL advance restarts the current track —
   *   exactly what `next()` does when there is no next index;
   * - a hidden row is SKIPPED, and a direction with nothing visible returns
   *   null, never a hidden fallback.
   */
  const advanceForCast = React.useCallback(
    (auto: boolean): MediaTrack | null => {
      const latest = queueRef.current;
      if (latest.tracks.length === 0) return null;
      const index = nextIndex(latest, { auto });
      if (index < 0) return null;
      // NEVER move into a track the viewer may not see: the queue closure can
      // predate the policy change, so the gate is checked HERE too.
      const target = findVisibleIndex(latest.tracks, index, policy, 1, latest.repeat === "all");
      if (target < 0) return null;
      const track = latest.tracks[target];
      if (!track) return null;
      const nextQueue = { ...latest, index: target };
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      return track;
    },
    [policy]
  );

  /**
   * The cast-safe backward step: choose the previous visible track and move
   * the queue's index, but NEVER start local audio. The caller (CastProvider)
   * loads the returned track on the receiver.
   */
  const previousForCast = React.useCallback((): MediaTrack | null => {
    const latest = queueRef.current;
    if (latest.tracks.length === 0) return null;
    const index = previousIndex(latest);
    if (index < 0) return null;
    const target = findVisibleIndex(latest.tracks, index, policy, -1, latest.repeat === "all");
    if (target < 0) return null;
    const track = latest.tracks[target];
    if (!track) return null;
    const nextQueue = { ...latest, index: target };
    queueRef.current = nextQueue;
    setQueue(nextQueue);
    return track;
  }, [policy]);

  const positionRef = React.useRef(position);
  React.useEffect(() => {
    positionRef.current = position;
  }, [position]);

  const previous = React.useCallback(async () => {
    if (positionRef.current > 3) {
      // Past three seconds "previous" restarts. While casting, the receiver
      // gets the reload, never the paused local player.
      const sink = castSinkRef.current;
      if (sink) {
        const track = queue.index >= 0 ? queue.tracks[queue.index] : null;
        if (track) await sink(track);
        return;
      }
      await player.seekTo(0);
      return;
    }
    if (queue.tracks.length === 0) return;
    const index = previousIndex(queue);
    const target = findVisibleIndex(queue.tracks, index, policy, -1, queue.repeat === "all");
    if (target < 0) {
      player.pause();
      return;
    }
    await goTo(target);
  }, [goTo, player, policy, queue]);

  /**
   * The auto-advance effect's REF VIEW of "a start is in flight".
   *
   * The state is the truth; the ref is what the effect reads, because an
   * effect must read the LATEST committed value at the moment it runs — a
   * state captured in the render scope can be one commit behind. It is
   * written HERE, from an effect, and never during render.
   */
  React.useEffect(() => {
    startingRef.current = start.inFlight;
  }, [start.inFlight]);

  /**
   * Every start clears the "this finish was already handled" memory.
   *
   * The same track may finish again (repeat one), and the next track's
   * finish must not be swallowed by the previous one's key — so the memory
   * is cleared on EVERY start, not only when the track changes.
   */
  React.useEffect(() => {
    finishedRef.current = null;
  }, [start.seq]);

  React.useEffect(() => {
    if (!status?.didJustFinish) {
      awaitingFinishResetRef.current = false;
      return;
    }
    if (castSinkRef.current) return;
    if (awaitingFinishResetRef.current) return;
    if (startingRef.current) return;
    const key = current?.id ?? "none";
    if (finishedRef.current === key) return;
    finishedRef.current = key;
    awaitingFinishResetRef.current = true;
    const index = nextIndex(queue, { auto: true });
    if (index < 0) {
      player.pause();
      return;
    }
    // NEVER roll into a track the viewer may not see: the queue the effect
    // still holds can predate the viewer's change, so the gate is checked
    // here too, not only where the queue is built.
    const target = findVisibleIndex(queue.tracks, index, policy, 1, queue.repeat === "all");
    if (target < 0) {
      player.pause();
      return;
    }
    queueMicrotask(() => { void goTo(target, { autoAdvance: true }); });
  }, [current?.id, goTo, player, policy, queue, status?.didJustFinish]);

  /**
   * Native ExoPlayer runtime error recovery (e.g. expired/403 googlevideo URL
   * or transient stream hiccup mid-playlist).
   *
   * 1. First failure on a track: bust its cached stream URL and reload ONCE.
   * 2. Second failure on the same track: surface the error and, if playing a
   *    multi-track queue, auto-skip to the next visible track (max 3 skips).
   */
  const statusError =
    typeof status?.error === "string" && status.error.trim().length > 0
      ? status.error
      : null;

  React.useEffect(() => {
    if (!statusError) {
      awaitingErrorResetRef.current = false;
      return;
    }
    if (castSinkRef.current) return;
    if (awaitingErrorResetRef.current) return;
    if (startingRef.current || start.inFlight) return;
    if (!current) return;
    const seqKey = `${start.seq}:${current.id}`;
    if (handledErrorSeqRef.current === seqKey) return;
    handledErrorSeqRef.current = seqKey;
    awaitingErrorResetRef.current = true;

    if (retriedErrorTrackRef.current !== current.id) {
      retriedErrorTrackRef.current = current.id;
      if (typeof invalidateAudioCache === "function") {
        invalidateAudioCache(current.id);
      }
      queueMicrotask(() => {
        void startTrack(current, { autoAdvance: queue.tracks.length > 1 });
      });
      return;
    }

    retriedErrorTrackRef.current = null;
    if (queue.tracks.length > 1 && consecutiveFailuresRef.current < 3) {
      const index = nextIndex(queue, { auto: true });
      const target =
        index >= 0
          ? findVisibleIndex(queue.tracks, index, policy, 1, queue.repeat === "all")
          : -1;
      if (target >= 0 && target !== queue.index) {
        consecutiveFailuresRef.current += 1;
        queueMicrotask(() => {
          setError("play_failed");
          void goTo(target, { autoAdvance: true });
        });
        return;
      }
    }
    queueMicrotask(() => {
      setError("play_failed");
    });
  }, [current, goTo, policy, queue, start.inFlight, start.seq, startTrack, statusError]);

  const toggle = React.useCallback(() => {
    // A live cast owns the sound: a surface that only knows `toggle` (the
    // wall widget) must start the receiver, never the paused local player.
    const sink = castSinkRef.current;
    if (sink) {
      const track = queue.index >= 0 ? queue.tracks[queue.index] : null;
      if (track) void sink(track).catch(() => {});
      return;
    }
    if (playing) player.pause();
    else player.play();
  }, [player, playing, queue.index, queue.tracks]);

  const seek = React.useCallback(
    async (seconds: number) => {
      const target = Math.min(Math.max(seconds, 0), duration || seconds);
      await player.seekTo(target);
    },
    [duration, player]
  );

  const setRepeat = React.useCallback(
    (mode: RepeatMode) => {
      setQueue((q) => ({ ...q, repeat: mode }));
      persistSettings({ ...settings, repeat: mode });
    },
    [persistSettings, settings]
  );

  const cycleRepeatMode = React.useCallback(() => {
    setRepeat(cycleRepeat(queue.repeat));
  }, [queue.repeat, setRepeat]);

  const toggleShuffleMode = React.useCallback(() => {
    setQueue((q) => toggleShuffle(q));
    persistSettings({ ...settings, shuffle: !settings.shuffle });
  }, [persistSettings, settings]);

  const addToQueue = React.useCallback(
    (track: MediaTrack) => {
      // Fail closed: a track the viewer may not see never joins the queue.
      if (isContentHidden(track, policy)) return;
      setQueue((q) => {
        if (q.tracks.length === 0) return createQueue([track], 0, q.repeat);
        return { ...q, tracks: [...q.tracks, track], baseTracks: [...q.baseTracks, track] };
      });
    },
    [policy]
  );

  const removeFromQueue = React.useCallback((index: number) => {
    setQueue((q) => removeAt(q, index));
  }, []);

  const moveQueueItem = React.useCallback((from: number, to: number) => {
    setQueue((q) => moveInQueue(q, from, to));
  }, []);

  const playNext = React.useCallback(
    (track: MediaTrack) => {
      // Fail closed: a track the viewer may not see never enters Play Next.
      if (isContentHidden(track, policy)) return;
      setQueue((q) => insertNext(q, track));
    },
    [policy]
  );

  const clearQueue = React.useCallback(() => {
    setQueue((q) => clearUpcoming(q));
  }, []);

  const setSleepTimer = React.useCallback((minutes: number | null) => {
    if (sleepTimerRef.current) {
      clearTimeout(sleepTimerRef.current);
      sleepTimerRef.current = null;
    }
    if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) {
      setSleepTimerEndsAt(null);
      return;
    }
    const ms = Math.round(minutes * 60 * 1000);
    setSleepTimerEndsAt(Date.now() + ms);
    sleepTimerRef.current = setTimeout(() => {
      sleepTimerRef.current = null;
      setSleepTimerEndsAt(null);
      try {
        playerRef.current.pause();
      } catch {
        // ignore native pause error
      }
      const castPause = castPauseRef.current;
      if (castPause) {
        void castPause().catch(() => {});
      }
    }, ms);
  }, []);

  const downloadCurrent = React.useCallback(async () => {
    if (!current) return;
    const dest = localFileFor(current.id);
    try {
      const directory = new Directory(musicDir());
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
      if (!dest.exists) {
        if (totalDownloadBytes(downloads) >= DOWNLOAD_CAP_BYTES) {
          setError("Download limit reached (2 GB). Delete a track first.");
          return;
        }
        const url = await resolveStreamUrl(current.id);
        await File.downloadFileAsync(url, dest, { idempotent: true });
      }
      const entry: DownloadEntry = {
        id: current.id,
        title: current.title,
        artist: current.artist,
        album: current.album,
        durationSeconds: current.durationSeconds,
        artworkUrl: current.artworkUrl,
        // The rating travels WITH the download: the tray is a track surface,
        // so a kid may only see a row that says "not marked explicit".
        explicit: current.explicit,
        fileUri: dest.uri,
        bytes: dest.size ?? 0,
        savedAt: Date.now(),
      };
      const list = upsertDownload(downloads, entry);
      setDownloads(list);
      await saveDownloads(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "download_failed");
    }
  }, [current, downloads]);

  const removeDownload = React.useCallback(
    async (id: string) => {
      const file = localFileFor(id);
      try {
        if (file.exists) file.delete();
      } catch {
        // A missing file is already the desired end state.
      }
      const list = removeDownloadEntry(downloads, id);
      setDownloads(list);
      await saveDownloads(list);
    },
    [downloads]
  );

  const setExplicitFilter = React.useCallback(
    (enabled: boolean) => persistSettings({ ...settings, explicitFilter: enabled }),
    [persistSettings, settings]
  );

  /**
   * The family's own list — the SECOND signal beside the badge.
   *
   * A term the parent types is kept AS TYPED (so the editor can show it
   * back), and the POLICY carries it normalized, so the rule applies at once:
   * a term added a moment ago blocks the next track the kid asks for, with
   * no restart and no reload.
   *
   * A blank term is ignored (an empty term must never match anything) and a
   * duplicate is ignored too — the same term twice is still one rule, so the
   * list stays the family's, not the app's.
   *
   * The list is changed with a FUNCTIONAL update, so the callback always
   * works on the list as it stands — the state may still be filling up from
   * the store when the parent types the first term. The write itself is the
   * persist effect's job (see above): it waits for the store, so a term
   * added in the first moments can never overwrite what the family already
   * blocked.
   */
  const addDenied = React.useCallback(async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    const normalized = normalizeTerm(trimmed);
    setDenylist((prev) => {
      if (prev.some((entry) => normalizeTerm(entry.term) === normalized)) return prev;
      return [...prev, { term: trimmed, addedAt: Date.now() }];
    });
  }, []);

  /**
   * Removes EVERY entry whose term matches — the family may have added the
   * same word twice, and unblocking must unblock it completely.
   */
  const removeDenied = React.useCallback(async (term: string) => {
    const normalized = normalizeTerm(term);
    if (!normalized) return;
    setDenylist((prev) => {
      const next = prev.filter((entry) => normalizeTerm(entry.term) !== normalized);
      return next.length === prev.length ? prev : next;
    });
  }, []);

  /**
   * Stop playback (local engine + lock screen), clear the current track and
   * the queue, and drop the lock-screen session. Idempotent: a no-op when
   * nothing is playing. Cast disconnect is handled by the UI layer (which has
   * access to useCast()); this clears the provider's view of the playback.
   */
  const stopAndClear = React.useCallback(() => {
    startTokenRef.current += 1;
    consecutiveFailuresRef.current = 0;
    retriedErrorTrackRef.current = null;
    handledErrorSeqRef.current = null;
    try {
      playerRef.current.pause();
    } catch {
      // A native throw must not escape.
    }
    try {
      playerRef.current.setActiveForLockScreen?.(false);
    } catch {
      // A native throw must not escape.
    }
    setStart((s) => (s.inFlight ? { ...s, inFlight: false } : s));
    const empty = createQueue([], -1);
    queueRef.current = empty;
    setQueue(empty);
    setError(null);
  }, []);

  /**
   * What the provider HANDS OUT is what the viewer may see: the downloads
   * tray and the history are device-global, so they are filtered against
   * the policy here — a kid never receives a row they may not see.
   */
  const visibleDownloads = React.useMemo(
    () => visibleTracks(downloads, policy),
    [downloads, policy]
  );
  const visibleHistory = React.useMemo(
    () => visibleTracks(history, policy),
    [history, policy]
  );
  const visibleLikedTracks = React.useMemo(
    () => visibleTracks(rawLikedTracks, policy),
    [rawLikedTracks, policy]
  );
  const visiblePlaylists = React.useMemo(
    () =>
      rawPlaylists.map((pl) => {
        const vis = visibleTracks(pl.tracks, policy);
        return {
          ...pl,
          tracks: vis,
          hiddenTrackCount: Math.max(0, pl.tracks.length - vis.length),
        };
      }),
    [rawPlaylists, policy]
  );

  const isLiked = React.useCallback(
    (trackId: string) => isTrackLiked(visibleLikedTracks, trackId),
    [visibleLikedTracks]
  );

  const toggleLike = React.useCallback(
    (track: MediaTrack) => {
      const alreadyLiked = isTrackLiked(rawLikedTracks, track.id);
      if (!alreadyLiked && isContentHidden(track, policy)) return;
      setRawLikedTracks((prev) => toggleLikedTrack(prev, track));
    },
    [policy, rawLikedTracks]
  );

  const createPlaylist = React.useCallback(
    (name: string, emoji = "🎵", initialTracks: MediaTrack[] = []) => {
      const safeTracks = visibleTracks(initialTracks, policy);
      setRawPlaylists((prev) => createCustomPlaylistEntry(prev, name, emoji, safeTracks));
    },
    [policy]
  );

  const deletePlaylist = React.useCallback((playlistId: string) => {
    setRawPlaylists((prev) => deleteCustomPlaylistEntry(prev, playlistId));
  }, []);

  const addTrackToPlaylist = React.useCallback(
    (playlistId: string, track: MediaTrack) => {
      if (isContentHidden(track, policy)) return;
      setRawPlaylists((prev) => addTrackToPlaylistEntry(prev, playlistId, track));
    },
    [policy]
  );

  const removeTrackFromPlaylist = React.useCallback(
    (playlistId: string, trackId: string) => {
      setRawPlaylists((prev) => removeTrackFromPlaylistEntry(prev, playlistId, trackId));
    },
    []
  );

  /* eslint-disable react-hooks/refs -- the transport callbacks read the player/cast refs only when a user action invokes them, never during render */
  const coreValue = React.useMemo<PlaybackCoreValue>(
    () => ({
      current,
      queue: visibleTracks(queue.tracks, policy),
      index: queue.index,
      playing,
      duration,
      buffering: !!status?.isBuffering,
      repeat: queue.repeat,
      shuffle: queue.shuffle,
      error,
      downloads: visibleDownloads,
      downloadBytes: totalDownloadBytes(visibleDownloads),
      history: visibleHistory,
      likedTracks: visibleLikedTracks,
      playlists: visiblePlaylists,
      sleepTimerEndsAt,
      settings,
      denylist,
      policy,
      streamFormat,
      play,
      playQueueAt,
      toggle,
      next,
      advanceForCast,
      previousForCast,
      setCastSink,
      setCastPause,
      pauseLocal,
      recordHistory,
      parkLocal,
      previous,
      seek,
      setRepeat,
      cycleRepeatMode,
      toggleShuffleMode,
      addToQueue,
      playNext,
      clearQueue,
      setSleepTimer,
      isLiked,
      toggleLike,
      createPlaylist,
      deletePlaylist,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      removeFromQueue,
      moveQueueItem,
      downloadCurrent,
      removeDownload,
      setExplicitFilter,
      addDenied,
      removeDenied,
      stopAndClear,
      musicParentUnlocked,
      unlockMusicParent,
      lockMusicParent,
      player,
    }),
    [
      addDenied, addToQueue, addTrackToPlaylist, advanceForCast, clearQueue, createPlaylist,
      current, cycleRepeatMode, deletePlaylist, downloadCurrent, duration, error, denylist,
      isLiked, moveQueueItem, next, parkLocal, pauseLocal, play, playNext, playQueueAt,
      playing, policy, previous, previousForCast, queue.index, queue.repeat, queue.shuffle,
      queue.tracks, removeDenied, removeDownload, removeFromQueue, removeTrackFromPlaylist,
      seek, recordHistory, setCastPause, setCastSink, setExplicitFilter, setRepeat,
      setSleepTimer, settings, sleepTimerEndsAt, status?.isBuffering, streamFormat, toggle,
      toggleLike, toggleShuffleMode, visibleDownloads, visibleHistory, visibleLikedTracks,
      visiblePlaylists, stopAndClear, musicParentUnlocked, unlockMusicParent, lockMusicParent, player,
    ]
  );

  const value = React.useMemo<PlaybackValue>(
    () => ({
      ...coreValue,
      position,
    }),
    [coreValue, position]
  );
  /* eslint-enable react-hooks/refs */

  return (
    <CoreCtx.Provider value={coreValue}>
      <PositionCtx.Provider value={position}>
        <Ctx.Provider value={value}>{children}</Ctx.Provider>
      </PositionCtx.Provider>
    </CoreCtx.Provider>
  );
}

export function usePlayback(): PlaybackValue {
  const value = React.useContext(Ctx);
  if (!value) throw new Error("usePlayback must be used inside PlaybackProvider");
  return value;
}

export function usePlaybackCore(): PlaybackCoreValue {
  const core = React.useContext(CoreCtx);
  const pb = React.useContext(Ctx);
  if (core) return core;
  if (pb) return pb;
  throw new Error("usePlaybackCore must be used inside PlaybackProvider");
}

/** Optional lock hook for ambient routes (like /screensaver) that may mount in tests without PlaybackProvider. */
export function useOptionalLockMusicParent(): (() => void) | undefined {
  const core = React.useContext(CoreCtx);
  const pb = React.useContext(Ctx);
  return core?.lockMusicParent ?? pb?.lockMusicParent;
}

export function usePlaybackPosition(): number {
  const live = React.useContext(PositionCtx);
  const pb = React.useContext(Ctx);
  if (live !== 0) return live;
  return pb?.position ?? 0;
}

import React from "react";
import {
  CastContext,
  useCastSession,
  useCastState,
  useDevices,
  useMediaStatus,
  useStreamPosition,
} from "react-native-google-cast";
import { invalidateAudioCache, resolveAudio } from "../../modules/youtube-engine";
import {
  getCastDevices,
  getCurrentCastDevice,
  isCastBridgeAvailable,
  selectCastDevice,
  subscribeCastDevices,
  triggerActiveCastScan,
  type CastBridgeDevice,
} from "../../modules/cast-bridge";
import {
  castErrorCopy,
  castMediaInfo,
  castStatusAction,
  normalizeCastState,
  toTargets,
  type CastStateValue,
  type CastTarget,
} from "./cast";
import { isContentHidden } from "./explicit";
import { usePlaybackCore } from "./playback";
import type { MediaTrack } from "./types";

export interface CastValue {
  state: CastStateValue;
  devices: CastTarget[];
  target: CastTarget | null;
  casting: boolean;
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number | null;
  busy: boolean;
  error: string | null;
  volume: number;
  muted: boolean;
  connect: (id: string) => Promise<boolean>;
  startCast: (track: MediaTrack) => Promise<void>;
  disconnect: () => Promise<void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seek: (seconds: number) => Promise<void>;
  advance: (auto: boolean) => Promise<void>;
  previous: () => Promise<void>;
  setVolume: (value: number) => Promise<void>;
  adjustVolume: (delta: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  refreshDevices?: () => Promise<void>;
  openNativeDialog?: () => Promise<boolean>;
}

interface CastClient {
  loadMedia: (request: { mediaInfo: ReturnType<typeof castMediaInfo>; autoplay: boolean }) => Promise<void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  seek: (options: { position: number }) => Promise<void>;
}

interface CastSessionLike {
  client: CastClient;
  getCastDevice: () => Promise<{
    deviceId?: string | null;
    friendlyName?: string | null;
    capabilities?: readonly string[];
    modelName?: string | null;
  } | null>;
  getVolume: () => Promise<number>;
  isMute: () => Promise<boolean>;
  setVolume: (volume: number) => void;
  setMute: (mute: boolean) => void;
}

interface SessionWaiterOptions {
  timeoutMs?: number;
  targetName?: string;
  isGroup?: boolean;
  previousDeviceId?: string | null;
}

const SINGLE_DEVICE_CONNECT_TIMEOUT_MS = 6000;
const GROUP_CONNECT_TIMEOUT_MS = 15000;

interface SessionWaiter {
  session: Promise<CastSessionLike | null>;
  cancel: () => void;
}

/**
 * Wait for the SDK to report a session on `deviceId`.
 *
 * The listeners are registered BEFORE `startSession` is called: on the tablet
 * the receiver announces its session while `startSession` is still resolving,
 * and an event that lands before the listener is attached would be lost.
 * `startSession` resolves when the route has been selected — the actual
 * session arrives later through `onSessionStarted` (or `onSessionResumed`,
 * or fails through `onSessionStartFailed`) — while reading the session
 * synchronously can see `null` on a first connect and the OLD device on a
 * switch, so the wait is bounded and only accepts a session whose device
 * actually matches. Speaker groups get a longer timeout and accept a
 * friendlyName match when Android reports the group leader's id.
 */
function waitForSession(
  deviceId: string,
  options: SessionWaiterOptions = {}
): SessionWaiter {
  const manager = CastContext.sessionManager as typeof CastContext.sessionManager & {
    onSessionResumed?: (handler: (session: unknown) => void) => { remove: () => void };
  };
  const timeoutMs = options.timeoutMs ?? SINGLE_DEVICE_CONNECT_TIMEOUT_MS;
  const targetNameLower = options.targetName?.trim().toLowerCase() ?? "";
  let settled = false;
  let startedSub: { remove: () => void } | null = null;
  let resumedSub: { remove: () => void } | null = null;
  let failedSub: { remove: () => void } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveSession!: (session: CastSessionLike | null) => void;
  const session = new Promise<CastSessionLike | null>((resolve) => {
    resolveSession = resolve;
  });

  const finish = (next: CastSessionLike | null) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    startedSub?.remove();
    resumedSub?.remove();
    failedSub?.remove();
    resolveSession(next);
  };

  const matches = async (candidate: CastSessionLike | null): Promise<boolean> => {
    if (!candidate) return false;
    let device: {
      deviceId?: string | null;
      friendlyName?: string | null;
      capabilities?: readonly string[];
      modelName?: string | null;
    } | null = null;
    try {
      device = await candidate.getCastDevice();
    } catch {
      device = null;
    }
    if (!device?.deviceId && isCastBridgeAvailable()) {
      const bridgeCurrent = await getCurrentCastDevice().catch(() => null);
      if (bridgeCurrent) device = bridgeCurrent;
    }
    const candId = device?.deviceId?.trim() ?? "";
    if (candId === deviceId) return true;
    if (
      options.isGroup &&
      targetNameLower &&
      candId !== (options.previousDeviceId ?? "")
    ) {
      const candName = device?.friendlyName?.trim().toLowerCase() ?? "";
      if (candName && candName === targetNameLower) return true;
    }
    return false;
  };

  // Register BEFORE the read: the receiver can start between the two, and
  // an event that lands before the listener is attached would be lost.
  startedSub = manager.onSessionStarted((next) => {
    const cast = next as unknown as CastSessionLike;
    void matches(cast).then((ok) => { if (ok) finish(cast); });
  });
  resumedSub =
    manager.onSessionResumed?.((next) => {
      const cast = next as unknown as CastSessionLike;
      void matches(cast).then((ok) => { if (ok) finish(cast); });
    }) ?? null;
  failedSub = manager.onSessionStartFailed(() => finish(null));
  timer = setTimeout(() => finish(null), timeoutMs);

  void manager
    .getCurrentCastSession()
    .then(async (current) => {
      if (settled) return;
      const cast = current as unknown as CastSessionLike | null;
      if (await matches(cast)) finish(cast);
    })
    .catch(() => {
      // The lookup failed, but the receiver may still announce itself:
      // keep waiting for the event rather than failing the connect early.
    });

  return { session, cancel: () => finish(null) };
}

const CastContextValue = React.createContext<CastValue | null>(null);

/**
 * The receiver's media-session id.
 *
 * react-native-google-cast 4.9.1 does not include it in its published
 * `MediaStatus` type (the Android bridge omits it), but it is the field that
 * makes a completion unique: a repeat-one reload creates a NEW session for
 * the SAME track. It is read defensively and the guard falls back to the
 * track id when the receiver does not report it.
 */
type CastMediaStatus = {
  mediaSessionId?: number | null;
  mediaInfo?: { streamDuration?: number | null } | null;
};

export function CastProvider({ children }: { children: React.ReactNode }) {
  const playback = usePlaybackCore();
  const advanceForCast = playback.advanceForCast;
  const previousForCast = playback.previousForCast;
  const rawState = useCastState();
  const deviceList = useDevices();
  const [bridgeDevices, setBridgeDevices] = React.useState<CastBridgeDevice[] | null>(null);
  const [manualDevices, setManualDevices] = React.useState<
    { deviceId: string; friendlyName: string; capabilities?: readonly string[]; modelName?: string }[] | null
  >(null);

  // Subscribe to native Android MediaRouter discovery via CastBridge when
  // available. Unlike react-native-google-cast's RNGCDiscoveryManager (which
  // drops speaker groups once EXTRA_SESSION_ID attaches and uses passive
  // callbacks), CastBridge keeps active route discovery alive and preserves
  // Cast speaker groups alongside individual speakers.
  React.useEffect(() => {
    if (!isCastBridgeAvailable()) return;
    let alive = true;
    void getCastDevices().then((list) => {
      if (alive && list) setBridgeDevices(list);
    });
    const unsub = subscribeCastDevices((list) => {
      if (alive) setBridgeDevices(list);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const devices = React.useMemo(() => {
    if (bridgeDevices !== null && (bridgeDevices.length > 0 || deviceList.length === 0)) {
      return toTargets(bridgeDevices);
    }
    if (manualDevices && manualDevices.length > 0) {
      return toTargets([...manualDevices, ...deviceList]);
    }
    return toTargets(deviceList);
  }, [bridgeDevices, deviceList, manualDevices]);
  const session = useCastSession();
  const position = useStreamPosition();
  const status = useMediaStatus();
  const playerState = status?.playerState ?? null;
  const idleReason = status?.idleReason ?? null;
  const castStatus = status as CastMediaStatus | null;
  const mediaSessionId = castStatus?.mediaSessionId ?? null;
  const statusDuration =
    typeof castStatus?.mediaInfo?.streamDuration === "number" &&
    Number.isFinite(castStatus.mediaInfo.streamDuration) &&
    castStatus.mediaInfo.streamDuration > 0
      ? castStatus.mediaInfo.streamDuration
      : null;
  const playbackPolicy = playback.policy;
  const playbackCurrent = playback.current;
  const pauseLocal = playback.pauseLocal;
  const parkLocal = playback.parkLocal;
  const setCastSink = playback.setCastSink;
  const setCastPause = playback.setCastPause;
  const recordHistory = playback.recordHistory;

  const [target, setTarget] = React.useState<CastTarget | null>(null);
  const [track, setTrack] = React.useState<MediaTrack | null>(null);
  const [resolvedDuration, setResolvedDuration] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [volume, setVolumeState] = React.useState(0.5);
  const [muted, setMuted] = React.useState(false);
  const castTrackId = track?.id ?? null;
  const clientRef = React.useRef<CastClient | null>(null);
  const sessionRef = React.useRef<CastSessionLike | null>(null);
  const targetRef = React.useRef<CastTarget | null>(null);
  const playerStateRef = React.useRef<string | null>(playerState);
  const connectingRef = React.useRef(false);
  const openedNativeDialogRef = React.useRef(false);
  const playbackPolicyRef = React.useRef(playbackPolicy);
  const playbackQueueRef = React.useRef(playback.queue);
  const startCastRef = React.useRef<((next: MediaTrack) => Promise<void>) | null>(null);
  const advanceRef = React.useRef<((auto: boolean) => Promise<void>) | null>(null);
  /** Monotonic load token so stale async Cast resolves cannot overwrite newer track loads. */
  const castLoadTokenRef = React.useRef(0);
  /** Bounded consecutive auto-skips on Cast so a broken track does not halt a playlist. */
  const castAutoSkipsRef = React.useRef(0);
  /** Track id already retried once after a receiver `idle/error` status. */
  const castErrorRetryTrackRef = React.useRef<string | null>(null);
  /** Deduplicates repeated `idle/error` status ticks for the same track/session. */
  const lastErrorRef = React.useRef<string | null>(null);
  /** The last known receiver level, read by rapid nudges before a re-render. */
  const volumeRef = React.useRef(0.5);
  const mutedRef = React.useRef(false);
  /**
   * The generation of the audio hydration.
   *
   * A `getVolume`/`isMute` read can resolve long after the session it belongs
   * to is gone — or after the family has already nudged the new one. Every
   * session change and every user volume action bumps this epoch, so a stale
   * read is discarded instead of overwriting a newer level or the wrong
   * device's state.
   */
  const volumeEpochRef = React.useRef(0);
  /**
   * The completion the auto-advance has already handled.
   *
   * A receiver keeps reporting IDLE/FINISHED for the same completion until it
   * loads the next item, and React can re-run the effect for other reasons —
   * so the effect remembers the session + track it already advanced from.
   */
  const lastFinishedRef = React.useRef<string | null>(null);
  /** The session the next successful load belongs to (read by `startCast`). */
  const mediaSessionIdRef = React.useRef<number | null>(null);
  /**
   * Whether a cast session had been established before it disappeared.
   *
   * The session effect must park the local transport only when a LIVE session
   * ends with a cast track on the surface — never on mount, and never for a
   * provider that merely holds a track while no session ever existed.
   */
  const hadSessionRef = React.useRef(false);
  /** The latest cast track — read by the session-end effect. */
  const trackRef = React.useRef<MediaTrack | null>(null);
  /** The provider's latest current track — the park fallback when the cast track is gone. */
  const playbackCurrentRef = React.useRef<MediaTrack | null>(playbackCurrent);

  React.useEffect(() => {
    mediaSessionIdRef.current = mediaSessionId;
  }, [mediaSessionId]);

  React.useEffect(() => {
    trackRef.current = track;
  }, [track]);

  React.useEffect(() => {
    playbackCurrentRef.current = playbackCurrent;
  }, [playbackCurrent]);

  React.useEffect(() => {
    playerStateRef.current = playerState;
  }, [playerState]);

  React.useEffect(() => {
    playbackPolicyRef.current = playbackPolicy;
  }, [playbackPolicy]);

  React.useEffect(() => {
    playbackQueueRef.current = playback.queue;
  }, [playback.queue]);

  /**
   * The track the last teardown already parked.
   *
   * A normal Stop is seen twice — once by `disconnect` and once by the
   * session-end effect — and both would resolve/replace the same track. The
   * guard collapses them into one park; every new cast load clears it.
   */
  const lastParkedRef = React.useRef<string | null>(null);

  const parkOnce = React.useCallback(
    async (next: MediaTrack) => {
      if (lastParkedRef.current === next.id) return;
      lastParkedRef.current = next.id;
      await parkLocal(next);
    },
    [parkLocal]
  );

  /**
   * The receiver owns its own amplifier level: read it whenever a session
   * arrives so the sheet describes the device, not a stale default. A
   * receiver that cannot answer keeps the last known value.
   *
   * The read is only committed when it still belongs to the current session
   * AND no newer session change or user action happened while it was in
   * flight. `allSettled` keeps a failed `isMute` from discarding a good
   * `getVolume` (and vice versa).
   */
  const hydrateAudio = React.useCallback(async (active: CastSessionLike | null) => {
    if (!active) return;
    const epoch = volumeEpochRef.current;
    const [levelResult, muteResult] = await Promise.allSettled([
      Promise.resolve().then(() => active.getVolume()),
      Promise.resolve().then(() => active.isMute()),
    ]);
    if (volumeEpochRef.current !== epoch || sessionRef.current !== active) return;
    if (levelResult.status === "fulfilled") {
      const level = levelResult.value;
      if (typeof level === "number" && Number.isFinite(level)) {
        volumeRef.current = level;
        setVolumeState(level);
      }
    }
    if (muteResult.status === "fulfilled") {
      const mute = muteResult.value;
      mutedRef.current = mute;
      setMuted(mute);
    }
  }, []);

  React.useEffect(() => {
    if (session) {
      volumeEpochRef.current += 1;
      hadSessionRef.current = true;
      clientRef.current = session.client as unknown as CastClient;
      sessionRef.current = session as unknown as CastSessionLike;
      void hydrateAudio(sessionRef.current);
      // Always read the session's device so both restored sessions at mount
      // AND dynamic speaker-group changes from Android's native Cast dialog
      // keep the target badge/name accurate.
      const hadTargetBefore = targetRef.current !== null;
      let cancelled = false;
      void (async () => {
        try {
          let device = await (session as unknown as CastSessionLike)
            .getCastDevice()
            .catch(() => null);
          if (!device?.deviceId && isCastBridgeAvailable()) {
            device = await getCurrentCastDevice().catch(() => null);
          }
          const id = device?.deviceId?.trim();
          const name = device?.friendlyName?.trim();
          if (cancelled || !id || !name) return;
          const modelName = device?.modelName?.trim();
          const isGroup = Boolean(
            device?.capabilities?.includes("MultizoneGroup") ||
              (modelName && /group/i.test(modelName))
          );
          const hydrated: CastTarget = { id, name };
          if (isGroup) hydrated.isGroup = true;
          if (modelName) hydrated.modelName = modelName;
          const prev = targetRef.current;
          if (
            prev &&
            prev.id === hydrated.id &&
            prev.name === hydrated.name &&
            Boolean(prev.isGroup) === Boolean(hydrated.isGroup)
          ) {
            return;
          }
          targetRef.current = hydrated;
          setTarget(hydrated);
          // The sink effect pauses local and drops the lock screen; pausing
          // here too means a restored or native-dialog session is silent immediately.
          pauseLocal();
          if (
            !hadTargetBefore &&
            !connectingRef.current &&
            openedNativeDialogRef.current &&
            !trackRef.current &&
            playbackCurrentRef.current &&
            !isContentHidden(playbackCurrentRef.current, playbackPolicyRef.current)
          ) {
            openedNativeDialogRef.current = false;
            void startCastRef.current?.(playbackCurrentRef.current);
          }
        } catch {
          // A restored session that cannot name its device stays targetless;
          // the sheet can still connect again.
        }
      })();
      return () => { cancelled = true; };
    }
    if (connectingRef.current) {
      // Switching from one speaker to another (or to a speaker group like
      // Downstairs) briefly ends the old Cast session before the new one
      // starts. Let `connect` own the transition instead of clearing refs
      // or parking local audio mid-handoff.
      return;
    }
    clientRef.current = null;
    sessionRef.current = null;
    targetRef.current = null;
    openedNativeDialogRef.current = false;
    volumeEpochRef.current += 1;
    // A session can end before its last load ever reached the surface (the
    // receiver rejected it), so the local `track` is not the only thing worth
    // parking: `playback.current` is where the family's chosen track lives.
    const ended = hadSessionRef.current
      ? playbackCurrentRef.current ?? trackRef.current
      : null;
    hadSessionRef.current = false;
    if (!ended) {
      setTarget(null);
      setTrack(null);
      setResolvedDuration(null);
      return;
    }
    // A cast session ended with a track chosen: park the local player on that
    // track BEFORE the surface clears, so pressing Play after Stop resumes
    // the track the family was casting, not whatever the tablet held before
    // the cast began. Unmount cleanup never reaches here.
    let cancelled = false;
    void (async () => {
      await parkOnce(ended);
      if (cancelled) return;
      setTarget(null);
      setTrack(null);
      setResolvedDuration(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrateAudio, parkOnce, pauseLocal, session]);

  const connect = React.useCallback(
    async (id: string): Promise<boolean> => {
      const chosen = devices.find((device) => device.id === id) ?? null;
      if (!chosen) return false;
      const previousDeviceId = targetRef.current?.id ?? null;
      connectingRef.current = true;
      castLoadTokenRef.current += 1;
      castAutoSkipsRef.current = 0;
      castErrorRetryTrackRef.current = null;
      setBusy(true);
      setError(null);
      let opened = false;
      let waiter: SessionWaiter | null = null;
      try {
        // Subscribe and arm the bounded wait BEFORE starting: on the tablet
        // the receiver announces its session while `startSession` is still
        // resolving, and that event must not be missed.
        waiter = waitForSession(chosen.id, {
          timeoutMs: chosen.isGroup
            ? GROUP_CONNECT_TIMEOUT_MS
            : SINGLE_DEVICE_CONNECT_TIMEOUT_MS,
          targetName: chosen.name,
          isGroup: chosen.isGroup,
          previousDeviceId,
        });
        let current: CastSessionLike | null = null;
        if (isCastBridgeAvailable()) {
          const bridgeRes = await selectCastDevice(chosen.id, chosen.name);
          if (bridgeRes?.status === "already_connected") {
            opened = true;
            const existing = (await CastContext.sessionManager
              .getCurrentCastSession()
              .catch(() => null)) as unknown as CastSessionLike | null;
            if (existing?.client) {
              waiter.cancel();
              current = existing;
            } else {
              current = await waiter.session;
            }
          } else if (
            bridgeRes?.status === "selecting" ||
            bridgeRes?.status === "switching" ||
            bridgeRes?.status === "reselecting"
          ) {
            opened = true;
            current = await waiter.session;
          } else {
            opened = await CastContext.sessionManager.startSession(id);
            if (!opened) throw new Error("session not started");
            current = await waiter.session;
          }
        } else {
          opened = await CastContext.sessionManager.startSession(id);
          if (!opened) throw new Error("session not started");
          // `startSession` resolves when the route is selected; the SDK session
          // arrives later. Wait for the session that names THIS device — never
          // accept the old one on a switch.
          current = await waiter.session;
        }
        if (!current?.client) throw new Error("session unavailable");
        // The receiver owns the sound from here: silence the tablet at once,
        // without waiting for the sink effect (and without `toggle`, which
        // would route through the sink and reload the receiver).
        pauseLocal();
        const switched = previousDeviceId !== chosen.id;
        // A newer session owns the amplifier now: invalidate any read still
        // in flight for the previous one, then hydrate without blocking the
        // sheet (the session effect covers a late arrival too).
        volumeEpochRef.current += 1;
        hadSessionRef.current = true;
        clientRef.current = current.client;
        sessionRef.current = current;
        targetRef.current = chosen;
        setTarget(chosen);
        void hydrateAudio(current);
        if (switched) {
          setTrack(null);
          setResolvedDuration(null);
        }
        return true;
      } catch {
        // Every failure path settles the waiter and removes its listeners,
        // even when `startSession` refused or threw before the wait began.
        waiter?.cancel();
        // A failed SWITCH must not leave the previous receiver live, and a
        // FIRST connect that opened a session but could not reach its client
        // is just as live: end it before clearing, so it cannot keep playing
        // while local audio starts.
        if (opened || targetRef.current) {
          await CastContext.sessionManager.endCurrentSession(true).catch(() => {});
        }
        volumeEpochRef.current += 1;
        hadSessionRef.current = false;
        clientRef.current = null;
        sessionRef.current = null;
        targetRef.current = null;
        setTarget(null);
        setTrack(null);
        setResolvedDuration(null);
        setError(castErrorCopy(chosen.name));
        return false;
      } finally {
        connectingRef.current = false;
        setBusy(false);
      }
    },
    [devices, hydrateAudio, pauseLocal]
  );

  const loadOnCast = React.useCallback(
    async (next: MediaTrack, opts?: { autoAdvance?: boolean }): Promise<boolean> => {
      const client = clientRef.current;
      if (!client) {
        setError("Choose a device to cast to.");
        return false;
      }
      if (isContentHidden(next, playbackPolicy)) {
        setError("This track isn't available to cast.");
        return false;
      }
      const token = ++castLoadTokenRef.current;
      if (!opts?.autoAdvance) {
        castAutoSkipsRef.current = 0;
        castErrorRetryTrackRef.current = null;
      }
      // A new cast load arms the park guard again: a later Stop must park
      // even when it lands on the same track id as the previous one.
      lastParkedRef.current = null;
      setBusy(true);
      setError(null);
      try {
        if (typeof invalidateAudioCache === "function") {
          invalidateAudioCache(next.id);
        }
        let resolved = await resolveAudio(next.id).catch(async () => {
          if (typeof invalidateAudioCache === "function") {
            invalidateAudioCache(next.id);
          }
          return resolveAudio(next.id);
        });
        if (!resolved?.url) {
          if (typeof invalidateAudioCache === "function") {
            invalidateAudioCache(next.id);
          }
          resolved = await resolveAudio(next.id);
        }
        if (token !== castLoadTokenRef.current || clientRef.current !== client) {
          return false;
        }
        if (!resolved?.url) {
          throw new Error("empty_stream_url");
        }
        await client.loadMedia({ mediaInfo: castMediaInfo(next, resolved), autoplay: true });
        if (token !== castLoadTokenRef.current) return false;
        setResolvedDuration(
          typeof resolved?.durationSeconds === "number" &&
            Number.isFinite(resolved.durationSeconds) &&
            resolved.durationSeconds > 0
            ? resolved.durationSeconds
            : null
        );
        // The tablet never plays this track, so its local start path cannot
        // record it. Record after the load actually landed, exactly once.
        await recordHistory(next).catch(() => {});
        // A load re-arms the completion guard: the finish that started this
        // advance is done, and the receiver's NEXT finish (even of the same
        // track, repeat one) is a new completion. Keyed to the track now
        // loading so the stale IDLE/FINISHED status cannot fire twice.
        lastFinishedRef.current = `${mediaSessionIdRef.current ?? "none"}:${next.id}`;
        setTrack(next);
        return true;
      } catch {
        if (token !== castLoadTokenRef.current) return false;
        setError(castErrorCopy(targetRef.current?.name ?? "that device"));
        return false;
      } finally {
        if (token === castLoadTokenRef.current) {
          setBusy(false);
        }
      }
    },
    [playbackPolicy, recordHistory]
  );

  const startCast = React.useCallback(
    async (next: MediaTrack) => {
      await loadOnCast(next);
    },
    [loadOnCast]
  );

  React.useEffect(() => {
    startCastRef.current = startCast;
  }, [startCast]);

  /**
   * While a session is LIVE (connected, even if idle) every start path in
   * PlaybackProvider goes to the receiver. The sink is installed on `target`,
   * not `casting`, so a track started from search, the queue or the wall
   * widget reaches the TV before the first cast track exists.
   */
  React.useEffect(() => {
    setCastSink(target ? startCast : null);
    return () => setCastSink(null);
  }, [target, startCast, setCastSink]);

  const guarded = React.useCallback(async (run: () => Promise<void>) => {
    if (!clientRef.current) return;
    try {
      await run();
    } catch {
      setError("The cast stopped. Try again.");
    }
  }, []);

  React.useEffect(() => {
    if (playerState === "playing") {
      castAutoSkipsRef.current = 0;
      castErrorRetryTrackRef.current = null;
    }
    const action = castStatusAction({ playerState, idleReason });
    if (action === "none") {
      lastErrorRef.current = null;
      return;
    }
    if (action !== "error") return;

    const activeTrack = trackRef.current;
    if (playbackQueueRef.current.length > 1 && activeTrack && clientRef.current) {
      const errKey = `${mediaSessionId ?? "none"}:${activeTrack.id}`;
      if (lastErrorRef.current === errKey) return;
      lastErrorRef.current = errKey;

      if (castErrorRetryTrackRef.current !== activeTrack.id) {
        castErrorRetryTrackRef.current = activeTrack.id;
        void loadOnCast(activeTrack, { autoAdvance: true }).then((ok) => {
          if (!ok && clientRef.current && castAutoSkipsRef.current < 3) {
            castAutoSkipsRef.current += 1;
            void advanceRef.current?.(true);
          }
        });
        return;
      }
      if (castAutoSkipsRef.current < 3) {
        castErrorRetryTrackRef.current = null;
        castAutoSkipsRef.current += 1;
        void advanceRef.current?.(true);
        return;
      }
    }
    setError("The cast stopped. Try again.");
  }, [idleReason, loadOnCast, mediaSessionId, playerState]);

  React.useEffect(() => {
    if (!track) return;
    if (!isContentHidden(track, playbackPolicy)) return;
    let cancelled = false;
    void (async () => {
      try {
        await CastContext.sessionManager.endCurrentSession(true);
      } catch {
        if (!cancelled) {
          // The session may still be playing the hidden track: keep the cast
          // surface and say so instead of pretending the stop succeeded.
          setError("Couldn't stop casting. Try again.");
        }
        return;
      }
      if (cancelled) return;
      volumeEpochRef.current += 1;
      clientRef.current = null;
      sessionRef.current = null;
      targetRef.current = null;
      // Clear the surface only once the denial actually stopped the cast.
      setTrack(null);
      setTarget(null);
      setResolvedDuration(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [playbackPolicy, track]);

  const disconnect = React.useCallback(async () => {
    castLoadTokenRef.current += 1;
    castAutoSkipsRef.current = 0;
    castErrorRetryTrackRef.current = null;
    setBusy(true);
    setError(null);
    volumeEpochRef.current += 1;
    try {
      await CastContext.sessionManager.endCurrentSession(true);
      // Park on the track the family chose even when the receiver load FAILED
      // and never reached the surface: `playback.current` is what the local
      // transport would resume, and it is B, not the pre-cast local track.
      const toPark = playbackCurrent ?? track;
      if (toPark) await parkOnce(toPark);
      clientRef.current = null;
      sessionRef.current = null;
      targetRef.current = null;
      setTarget(null);
      setTrack(null);
      setResolvedDuration(null);
    } catch {
      setError("Couldn't stop casting. Try again.");
    } finally {
      setBusy(false);
    }
  }, [parkOnce, playbackCurrent, track]);

  const play = React.useCallback(async () => {
    if (playerStateRef.current === "idle" && trackRef.current) {
      await startCast(trackRef.current);
      return;
    }
    await guarded(async () => {
      await clientRef.current?.play();
    });
  }, [guarded, startCast]);

  const refreshDevices = React.useCallback(async () => {
    try {
      if (isCastBridgeAvailable()) {
        const active = await triggerActiveCastScan(10_000);
        if (Array.isArray(active)) {
          setBridgeDevices(active);
          return;
        }
      }
      const dm = (
        CastContext as typeof CastContext & {
          discoveryManager?: {
            getDevices?: () => Promise<
              { deviceId: string; friendlyName: string; capabilities?: readonly string[]; modelName?: string }[]
            >;
          };
        }
      ).discoveryManager;
      const found = await dm?.getDevices?.();
      if (Array.isArray(found)) {
        setManualDevices(found);
      }
    } catch {
      // Discovery refresh is best-effort.
    }
  }, []);

  const openNativeDialog = React.useCallback(async (): Promise<boolean> => {
    const show = (
      CastContext as typeof CastContext & { showCastDialog?: () => Promise<boolean> }
    ).showCastDialog;
    if (typeof show !== "function") return false;
    openedNativeDialogRef.current = true;
    try {
      const shown = await show();
      if (!shown) openedNativeDialogRef.current = false;
      return Boolean(shown);
    } catch {
      openedNativeDialogRef.current = false;
      return false;
    }
  }, []);

  const pause = React.useCallback(
    () => guarded(async () => { await clientRef.current?.pause(); }),
    [guarded]
  );

  React.useEffect(() => {
    setCastPause?.(target ? pause : null);
    return () => setCastPause?.(null);
  }, [target, pause, setCastPause]);

  const seek = React.useCallback(
    (seconds: number) => guarded(async () => { await clientRef.current?.seek({ position: seconds }); }),
    [guarded]
  );

  /**
   * The receiver's previous step.
   *
   * Past three seconds it restarts the current track on the receiver, exactly
   * like the local transport. Near the start it walks the queue backwards
   * through the SAME visibility gate and loads the previous visible track —
   * local audio is never touched.
   */
  const previous = React.useCallback(async () => {
    if ((position ?? 0) > 3) {
      await seek(0);
      return;
    }
    const next = previousForCast();
    if (!next) return;
    await startCast(next);
  }, [position, previousForCast, seek, startCast]);

  /**
   * The one transport's queue step: move the queue through the SAME
   * visibility gate as local playback, then load the chosen track on the
   * receiver with a FRESH resolve. Local audio is never touched here.
   */
  const advance = React.useCallback(
    async (auto: boolean) => {
      if (!auto) {
        const next = advanceForCast(false);
        if (!next) return;
        await loadOnCast(next, { autoAdvance: false });
        return;
      }
      // Auto-advance on Cast: if a track fails to resolve or load, retry it
      // once with a fresh URL, then skip up to 3 consecutive failing tracks
      // so a single broken song never stalls a playlist.
      let attempts = 0;
      let lastAttemptedId: string | null = null;
      while (attempts <= 3) {
        const next = advanceForCast(true);
        if (!next || next.id === lastAttemptedId) return;
        lastAttemptedId = next.id;
        let ok = await loadOnCast(next, { autoAdvance: true });
        if (!ok && clientRef.current) {
          ok = await loadOnCast(next, { autoAdvance: true });
        }
        if (ok || !clientRef.current) return;
        if (castAutoSkipsRef.current >= 3) return;
        castAutoSkipsRef.current += 1;
        attempts += 1;
      }
    },
    [advanceForCast, loadOnCast]
  );

  React.useEffect(() => {
    advanceRef.current = advance;
  }, [advance]);

  /**
   * The receiver's own amplifier, set to an absolute level.
   *
   * `setVolume` is synchronous in the SDK, so the state updates optimistically.
   * The epoch guard discards any in-flight hydration read that belongs to an
   * older session or predates this action, exactly like `adjustVolume`.
   *
   * RAISING the level lifts a mute, because a family reaching for the volume
   * (the bar, or the + step) expects to hear something. Lowering it never
   * unmutes: a quiet receiver stays quiet until it is asked for.
   */
  const setVolume = React.useCallback(async (value: number) => {
    // A level that is not a number can never reach the receiver: refuse it
    // before it invalidates a pending hydration.
    if (!Number.isFinite(value)) return;
    volumeEpochRef.current += 1;
    const active = sessionRef.current;
    if (!active) return;
    const next = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    const raised = next > volumeRef.current;
    active.setVolume(next);
    volumeRef.current = next;
    setVolumeState(next);
    if (raised && mutedRef.current) {
      active.setMute(false);
      mutedRef.current = false;
      setMuted(false);
    }
  }, []);

  /**
   * A relative nudge on the receiver's amplifier: read the latest level from
   * the ref (rapid presses must not see a stale render) and delegate.
   *
   * A positive nudge also lifts a mute even when the level is already at the
   * ceiling — a family reaching for Volume up expects to hear something.
   */
  const adjustVolume = React.useCallback(async (delta: number) => {
    const active = sessionRef.current;
    if (!active) return;
    await setVolume(volumeRef.current + delta);
    if (mutedRef.current && delta > 0) {
      active.setMute(false);
      mutedRef.current = false;
      setMuted(false);
    }
  }, [setVolume]);

  const toggleMute = React.useCallback(async () => {
    volumeEpochRef.current += 1;
    const active = sessionRef.current;
    if (!active) return;
    const next = !mutedRef.current;
    active.setMute(next);
    mutedRef.current = next;
    setMuted(next);
  }, []);

  const playing = status?.playerState === "playing";
  const buffering = status?.playerState === "buffering" || status?.playerState === "loading";

  /**
   * A receiver that finishes a track advances the queue ONCE.
   *
   * The guard is keyed by the media session + track, so the repeated
   * IDLE/FINISHED status the receiver keeps sending for the same completion
   * cannot roll the queue twice. A successful load re-arms it, so repeat-one
   * can finish the same track again. The deps are primitives: a position tick
   * (`useStreamPosition`) never re-runs this effect.
   */
  React.useEffect(() => {
    const action = castStatusAction({ playerState, idleReason });
    if (action === "none") {
      // The receiver has moved on (loading/playing/paused): the next finish
      // is a new completion, even when the same track repeats.
      lastFinishedRef.current = null;
      return;
    }
    if (action !== "advance" || !castTrackId) return;
    const key = `${mediaSessionId ?? "none"}:${castTrackId}`;
    if (lastFinishedRef.current === key) return;
    lastFinishedRef.current = key;
    void advance(true);
  }, [advance, castTrackId, idleReason, mediaSessionId, playerState]);

  const value = React.useMemo<CastValue>(
    () => ({
      state: normalizeCastState(rawState),
      devices,
      target,
      casting: track !== null,
      playing,
      buffering,
      position: position ?? 0,
      duration: statusDuration ?? resolvedDuration ?? track?.durationSeconds ?? null,
      busy,
      error,
      volume,
      muted,
      connect,
      startCast,
      disconnect,
      play,
      pause,
      seek,
      advance,
      previous,
      setVolume,
      adjustVolume,
      toggleMute,
      refreshDevices,
      openNativeDialog,
    }),
    [
      rawState,
      devices,
      target,
      track,
      playing,
      buffering,
      position,
      statusDuration,
      resolvedDuration,
      busy,
      error,
      volume,
      muted,
      connect,
      startCast,
      disconnect,
      play,
      pause,
      seek,
      advance,
      previous,
      setVolume,
      adjustVolume,
      toggleMute,
      refreshDevices,
      openNativeDialog,
    ]
  );

  return <CastContextValue.Provider value={value}>{children}</CastContextValue.Provider>;
}

export function useCast(): CastValue {
  const value = React.useContext(CastContextValue);
  if (!value) throw new Error("useCast must be used inside CastProvider");
  return value;
}

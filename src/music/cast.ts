import type { MediaTrack } from "./types";

export type CastStateValue =
  | "unavailable"
  | "noDevicesAvailable"
  | "notConnected"
  | "connecting"
  | "connected";

export interface CastTarget {
  id: string;
  name: string;
  isGroup?: boolean;
  modelName?: string;
}

export interface CastResolution {
  url: string;
  mimeType: string;
  durationSeconds: number | null;
}

const STATES: readonly CastStateValue[] = [
  "noDevicesAvailable", "notConnected", "connecting", "connected",
];

export function normalizeCastState(raw: string | null | undefined): CastStateValue {
  return raw && (STATES as readonly string[]).includes(raw) ? (raw as CastStateValue) : "unavailable";
}

export function toTargets(
  devices: {
    deviceId: string;
    friendlyName: string;
    capabilities?: readonly string[];
    modelName?: string;
  }[]
): CastTarget[] {
  const seen = new Set<string>();
  const targets: CastTarget[] = [];
  for (const device of devices) {
    const name = device.friendlyName.trim();
    if (!device.deviceId || !name || seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    const modelName = device.modelName?.trim();
    const isGroup = Boolean(
      device.capabilities?.includes("MultizoneGroup") ||
        (modelName && /group/i.test(modelName))
    );
    const target: CastTarget = { id: device.deviceId, name };
    if (isGroup) target.isGroup = true;
    if (modelName) target.modelName = modelName;
    targets.push(target);
  }
  return targets.sort((a, b) => {
    const ag = a.isGroup === true ? 0 : 1;
    const bg = b.isGroup === true ? 0 : 1;
    if (ag !== bg) return ag - bg;
    return a.name.localeCompare(b.name);
  });
}

export function castMediaInfo(track: MediaTrack, resolved: CastResolution) {
  return {
    contentUrl: resolved.url,
    contentType: resolved.mimeType,
    contentId: track.id,
    streamType: "buffered" as const,
    ...(resolved.durationSeconds !== null ? { streamDuration: resolved.durationSeconds } : {}),
    metadata: {
      type: "musicTrack" as const,
      title: track.title,
      artist: track.artist,
      albumTitle: track.album,
      ...(track.artworkUrl ? { images: [{ url: track.artworkUrl }] } : {}),
    },
  };
}

export function castStatusAction(
  status: { playerState?: string | null; idleReason?: string | null } | null | undefined,
): "advance" | "error" | "none" {
  if (!status || status.playerState !== "idle") return "none";
  if (status.idleReason === "finished") return "advance";
  if (status.idleReason === "error") return "error";
  return "none";
}

export function castErrorCopy(name: string): string {
  return `Couldn't cast to ${name}.`;
}

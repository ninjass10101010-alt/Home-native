import { requireNativeModule } from "expo-modules-core";

export interface CastBridgeDevice {
  deviceId: string;
  friendlyName: string;
  modelName?: string;
  capabilities?: readonly string[];
  isGroup?: boolean;
  isSelected?: boolean;
  hasActiveSession?: boolean;
}

export interface CastBridgeCurrentDevice {
  deviceId: string;
  friendlyName: string;
  modelName?: string;
  capabilities?: readonly string[];
  sessionId?: string | null;
  currentItemId?: number | null;
}

export interface SelectCastDeviceResult {
  status:
    | "selecting"
    | "switching"
    | "reselecting"
    | "already_connected"
    | "not_found"
    | "unavailable"
    | "error";
  device?: CastBridgeDevice | null;
  sessionId?: string | null;
}

interface NativeCastBridge {
  getDevices?: () => Promise<CastBridgeDevice[]>;
  triggerActiveScan?: (durationMs?: number) => Promise<CastBridgeDevice[]>;
  selectDevice?: (
    deviceId: string,
    targetName?: string | null
  ) => Promise<SelectCastDeviceResult>;
  getCurrentDevice?: () => Promise<CastBridgeCurrentDevice | null>;
  addListener?: (
    eventName: string,
    listener: (payload: { devices?: CastBridgeDevice[] }) => void
  ) => { remove: () => void };
}

function getNative(): NativeCastBridge | null {
  try {
    const mod = requireNativeModule("CastBridge") as NativeCastBridge | null;
    return mod && typeof mod === "object" ? mod : null;
  } catch {
    return null;
  }
}

export function isCastBridgeAvailable(): boolean {
  return getNative() !== null;
}

function sanitizeDevices(raw: unknown): CastBridgeDevice[] {
  if (!Array.isArray(raw)) return [];
  const out: CastBridgeDevice[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const d = item as Record<string, unknown>;
    const deviceId = typeof d.deviceId === "string" ? d.deviceId.trim() : "";
    const friendlyName = typeof d.friendlyName === "string" ? d.friendlyName.trim() : "";
    if (!deviceId || !friendlyName) continue;
    out.push({
      deviceId,
      friendlyName,
      modelName: typeof d.modelName === "string" ? d.modelName : undefined,
      capabilities: Array.isArray(d.capabilities)
        ? d.capabilities.filter((c): c is string => typeof c === "string")
        : undefined,
      isGroup: typeof d.isGroup === "boolean" ? d.isGroup : undefined,
      isSelected: typeof d.isSelected === "boolean" ? d.isSelected : undefined,
      hasActiveSession:
        typeof d.hasActiveSession === "boolean" ? d.hasActiveSession : undefined,
    });
  }
  return out;
}

export async function getCastDevices(): Promise<CastBridgeDevice[] | null> {
  const mod = getNative();
  if (!mod?.getDevices) return null;
  try {
    return sanitizeDevices(await mod.getDevices());
  } catch {
    return null;
  }
}

export async function triggerActiveCastScan(
  durationMs = 10_000
): Promise<CastBridgeDevice[] | null> {
  const mod = getNative();
  if (!mod?.triggerActiveScan) return null;
  try {
    return sanitizeDevices(await mod.triggerActiveScan(durationMs));
  } catch {
    return null;
  }
}

export async function selectCastDevice(
  deviceId: string,
  targetName?: string
): Promise<SelectCastDeviceResult | null> {
  const mod = getNative();
  if (!mod?.selectDevice) return null;
  try {
    const res = await mod.selectDevice(deviceId, targetName ?? null);
    if (!res || typeof res !== "object" || typeof res.status !== "string") {
      return null;
    }
    return res;
  } catch {
    return null;
  }
}

export async function getCurrentCastDevice(): Promise<CastBridgeCurrentDevice | null> {
  const mod = getNative();
  if (!mod?.getCurrentDevice) return null;
  try {
    const raw = await mod.getCurrentDevice();
    if (!raw || typeof raw !== "object") return null;
    const deviceId = typeof raw.deviceId === "string" ? raw.deviceId.trim() : "";
    const friendlyName =
      typeof raw.friendlyName === "string" ? raw.friendlyName.trim() : "";
    if (!deviceId || !friendlyName) return null;
    return {
      deviceId,
      friendlyName,
      modelName: typeof raw.modelName === "string" ? raw.modelName : undefined,
      capabilities: Array.isArray(raw.capabilities)
        ? raw.capabilities.filter((c): c is string => typeof c === "string")
        : undefined,
      sessionId: typeof raw.sessionId === "string" ? raw.sessionId : null,
      currentItemId:
        typeof raw.currentItemId === "number" && Number.isFinite(raw.currentItemId)
          ? raw.currentItemId
          : null,
    };
  } catch {
    return null;
  }
}

export function subscribeCastDevices(
  listener: (devices: CastBridgeDevice[]) => void
): () => void {
  const mod = getNative();
  if (!mod?.addListener) return () => {};
  try {
    const sub = mod.addListener("onDevicesUpdated", (payload) => {
      listener(sanitizeDevices(payload?.devices));
    });
    return () => {
      try {
        sub?.remove?.();
      } catch {
        // ignore unsubscribe errors
      }
    };
  } catch {
    return () => {};
  }
}

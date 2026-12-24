import { useCallback, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Seasonal Holiday / Christmas theme controller ("Warm Glass Noel").
 *
 * Modes:
 *   - "auto" (default): activates automatically during Christmas week (Dec 20 – Dec 26)
 *   - "on": always active (year-round preview / extended holiday celebration)
 *   - "off": disabled
 *
 * Under Jest (`typeof jest !== "undefined"`), `"auto"` stays dormant unless
 * `allowAutoInTest` is explicitly passed so unrelated unit tests remain 100%
 * deterministic regardless of the host calendar date.
 */

export const HOLIDAY_THEME_STORAGE_KEY = "consuela-holiday-theme";

export type HolidayThemeMode = "auto" | "on" | "off";

export type HolidayOccasion = "christmas_eve" | "christmas_day" | "holiday_season";

export interface HolidayOccasionCopy {
  occasion: HolidayOccasion;
  eyebrowTag: string;
  title: string;
  subtitle: string;
  badge: string | null;
}

type HolidayListener = (mode: HolidayThemeMode) => void;
const listeners = new Set<HolidayListener>();

let memoryMode: HolidayThemeMode = "auto";
let hydrated = false;
let pendingMusicQuery: string | null = null;

function notify(mode: HolidayThemeMode): void {
  for (const fn of listeners) {
    fn(mode);
  }
}

export function _resetHolidayThemeForTest(mode: HolidayThemeMode = "auto"): void {
  memoryMode = mode;
  hydrated = true;
  pendingMusicQuery = null;
  listeners.clear();
}

export function queuePendingHolidayMusicQuery(query: string): void {
  pendingMusicQuery = query.trim() || null;
}

export function consumePendingHolidayMusicQuery(): string | null {
  const next = pendingMusicQuery;
  pendingMusicQuery = null;
  return next;
}

/** True during the automatic Christmas window: December 20 – December 26 (local time). */
export function isWithinHolidayWindow(now: Date): boolean {
  return now.getMonth() === 11 && now.getDate() >= 20 && now.getDate() <= 26;
}

/** Resolves whether the holiday dashboard theme should render right now. */
export function isHolidayThemeActive(
  mode: HolidayThemeMode,
  now: Date = new Date(),
  options?: { allowAutoInTest?: boolean },
): boolean {
  if (mode === "on") return true;
  if (mode === "off") return false;
  if (typeof jest !== "undefined" && !options?.allowAutoInTest) {
    return false;
  }
  return isWithinHolidayWindow(now);
}

/** Produces date-aware editorial copy for Christmas Eve, Christmas Day, and Holiday week. */
export function resolveHolidayOccasion(now: Date): HolidayOccasionCopy {
  const month = now.getMonth();
  const day = now.getDate();

  if (month === 11 && day === 24) {
    return {
      occasion: "christmas_eve",
      eyebrowTag: "CHRISTMAS EVE",
      title: "Christmas Eve",
      subtitle: "Nochebuena · Holiday Music ♫",
      badge: "TONIGHT",
    };
  }

  if (month === 11 && day === 25) {
    return {
      occasion: "christmas_day",
      eyebrowTag: "MERRY CHRISTMAS",
      title: "Merry Christmas",
      subtitle: "Joy & warmth · Holiday Music ♫",
      badge: "DEC 25",
    };
  }

  if (month === 11 && day >= 1 && day < 24) {
    const daysLeft = 25 - day;
    return {
      occasion: "holiday_season",
      eyebrowTag: "HOLIDAY SEASON",
      title: "Happy Holidays",
      subtitle: `${daysLeft} ${daysLeft === 1 ? "day" : "days"} to Christmas · Music ♫`,
      badge: `${daysLeft}D`,
    };
  }

  return {
    occasion: "holiday_season",
    eyebrowTag: "HAPPY HOLIDAYS",
    title: "Happy Holidays",
    subtitle: "Cozy hearth · Holiday Music ♫",
    badge: null,
  };
}

export async function loadHolidayThemeMode(): Promise<HolidayThemeMode> {
  try {
    const raw = await AsyncStorage.getItem(HOLIDAY_THEME_STORAGE_KEY);
    if (raw === "auto" || raw === "on" || raw === "off") {
      memoryMode = raw;
    }
  } catch {
    // Keep memory default on storage error
  }
  hydrated = true;
  return memoryMode;
}

export async function saveHolidayThemeMode(mode: HolidayThemeMode): Promise<HolidayThemeMode> {
  memoryMode = mode;
  hydrated = true;
  notify(mode);
  try {
    await AsyncStorage.setItem(HOLIDAY_THEME_STORAGE_KEY, mode);
  } catch {
    // Non-fatal storage failure
  }
  return mode;
}

export function useHolidayTheme(now: Date = new Date()): {
  mode: HolidayThemeMode;
  active: boolean;
  copy: HolidayOccasionCopy;
  setMode: (next: HolidayThemeMode) => void;
} {
  const [mode, setLocalMode] = useState<HolidayThemeMode>(() => memoryMode);

  useEffect(() => {
    let alive = true;
    const listener: HolidayListener = (next) => {
      if (alive) setLocalMode(next);
    };
    listeners.add(listener);
    if (!hydrated) {
      void loadHolidayThemeMode().then((loaded) => {
        if (alive) setLocalMode(loaded);
      });
    }
    return () => {
      alive = false;
      listeners.delete(listener);
    };
  }, []);

  const setMode = useCallback((next: HolidayThemeMode) => {
    void saveHolidayThemeMode(next);
  }, []);

  return {
    mode,
    active: isHolidayThemeActive(mode, now),
    copy: resolveHolidayOccasion(now),
    setMode,
  };
}

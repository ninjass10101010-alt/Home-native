/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock factories */
import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { ThemeProvider, useTheme, type ThemeName } from "../src/theme/ThemeProvider";
import {
  _resetHolidayThemeForTest,
  consumePendingHolidayMusicQuery,
  HOLIDAY_THEME_STORAGE_KEY,
  isHolidayThemeActive,
  isWithinHolidayWindow,
  loadHolidayThemeMode,
  resolveHolidayOccasion,
  saveHolidayThemeMode,
} from "../src/theme/holidayTheme";
import { GRID_CELL_H, HomeWall } from "../src/home/HomeWall";
import { Screensaver } from "../src/screensaver/Screensaver";
import { SettingsPage } from "../src/settings/SettingsPage";

const mockPush = jest.fn();
let mockSectionParam: string | undefined = "appearance";

jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: mockPush, back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({ section: mockSectionParam }),
}));
jest.mock("../src/state/AuthProvider", () => {
  const actual = jest.requireActual("../src/state/AuthProvider");
  return {
    ...actual,
    useAuth: () => ({ member: null, role: null, hydrated: true, signOut: jest.fn(), poke: jest.fn() }),
  };
});
jest.mock("../src/state/SyncManager", () => ({
  useSync: () => ({ stale: false }),
}));
jest.mock("../src/api/client", () => ({
  api: jest.fn(async () => null),
  ApiError: class ApiError extends Error {},
}));
jest.mock("../src/api/auth", () => ({
  login: jest.fn(),
  quickLogin: jest.fn(),
  logout: jest.fn(async () => {}),
  whoami: jest.fn(async () => null),
  verifyPin: jest.fn(),
  verifyParentPin: jest.fn(),
}));

const members = [
  { name: "Jeffery Garcia", emoji: "👨" },
  { name: "Rebecca Garcia", emoji: "👩" },
  { name: "Aurora", emoji: "👧" },
];

function ThemeBoot({ mode, children }: { mode: ThemeName; children: React.ReactNode }) {
  const { theme, setTheme } = useTheme();
  React.useEffect(() => {
    if (theme !== mode) setTheme(mode);
  }, [theme, mode, setTheme]);
  return <>{children}</>;
}

describe("Holiday / Christmas dashboard theme ('Warm Glass Noel')", () => {
  beforeEach(async () => {
    mockPush.mockClear();
    mockSectionParam = "appearance";
    await AsyncStorage.clear();
    _resetHolidayThemeForTest("auto");
  });

  afterEach(() => {
    _resetHolidayThemeForTest("auto");
  });

  it("activates automatically during Dec 20–26 in production and resolves Christmas Eve / Christmas Day copy", () => {
    const dec19 = new Date(2026, 11, 19, 12, 0, 0);
    const dec20 = new Date(2026, 11, 20, 9, 0, 0);
    const dec24 = new Date(2026, 11, 24, 18, 30, 0);
    const dec25 = new Date(2026, 11, 25, 8, 15, 0);
    const dec26 = new Date(2026, 11, 26, 20, 0, 0);
    const dec27 = new Date(2026, 11, 27, 10, 0, 0);

    expect(isWithinHolidayWindow(dec19)).toBe(false);
    expect(isWithinHolidayWindow(dec20)).toBe(true);
    expect(isWithinHolidayWindow(dec24)).toBe(true);
    expect(isWithinHolidayWindow(dec25)).toBe(true);
    expect(isWithinHolidayWindow(dec26)).toBe(true);
    expect(isWithinHolidayWindow(dec27)).toBe(false);

    expect(isHolidayThemeActive("auto", dec24, { allowAutoInTest: true })).toBe(true);
    expect(isHolidayThemeActive("auto", dec19, { allowAutoInTest: true })).toBe(false);
    expect(isHolidayThemeActive("off", dec24, { allowAutoInTest: true })).toBe(false);
    expect(isHolidayThemeActive("on", new Date(2026, 6, 15, 12, 0, 0))).toBe(true);

    const eve = resolveHolidayOccasion(dec24);
    expect(eve.occasion).toBe("christmas_eve");
    expect(eve.title).toBe("Christmas Eve");
    expect(eve.eyebrowTag).toBe("CHRISTMAS EVE");
    expect(eve.badge).toBe("TONIGHT");

    const day = resolveHolidayOccasion(dec25);
    expect(day.occasion).toBe("christmas_day");
    expect(day.title).toBe("Merry Christmas");
    expect(day.eyebrowTag).toBe("MERRY CHRISTMAS");
    expect(day.badge).toBe("DEC 25");

    const countdown = resolveHolidayOccasion(new Date(2026, 11, 22, 10, 0, 0));
    expect(countdown.occasion).toBe("holiday_season");
    expect(countdown.subtitle).toContain("3 days to Christmas");
  });

  it("persists and reloads holiday mode from AsyncStorage", async () => {
    await saveHolidayThemeMode("on");
    expect(await AsyncStorage.getItem(HOLIDAY_THEME_STORAGE_KEY)).toBe("on");
    _resetHolidayThemeForTest("auto");
    expect(await loadHolidayThemeMode()).toBe("on");
  });

  it("renders the Christmas garland, Noel plaque, and frost trim on HomeWall without shifting bento geometry", () => {
    _resetHolidayThemeForTest("on");
    const christmasEve = new Date(2026, 11, 24, 17, 45, 0);

    for (const initialTheme of ["light", "dark"] as const) {
      mockPush.mockClear();
      const view = render(
        <ThemeProvider>
          <ThemeBoot mode={initialTheme}>
            <HomeWall
              members={members}
              onSelectMember={() => {}}
              greetingNow={christmasEve}
              onOpenMore={() => {}}
            />
          </ThemeBoot>
        </ThemeProvider>,
      );

      expect(view.getByTestId("holiday-garland-backdrop", { includeHiddenElements: true })).toBeTruthy();
      expect(view.getByTestId("holiday-eyebrow-tag").props.children).toContain("CHRISTMAS EVE");

      const hero = view.getByTestId("holiday-hero-card");
      expect(hero).toBeTruthy();

      // Bento 12-cell geometry & 8 default widgets remain pixel-identical
      expect(view.getByTestId("wall-grid").children.length).toBe(8);
      expect(view.getByTestId("widget-photos").props.style.height).toBe(GRID_CELL_H * 2 + 16);
      expect(view.getByTestId("widget-weather").props.style.height).toBe(GRID_CELL_H * 2 + 16);
      expect(view.getByTestId("widget-music").props.style.height).toBe(GRID_CELL_H);

      // Tapping the Noel plaque queues Holiday Music and routes to /music
      fireEvent.press(hero);
      expect(mockPush).toHaveBeenCalledWith("/music");
      expect(consumePendingHolidayMusicQuery()).toBe("christmas classics family holiday hits mix");

      view.unmount();
    }
  });

  it("decorates the ambient Screensaver with the midnight Noel garland and kicker when active", () => {
    _resetHolidayThemeForTest("on");
    const view = render(
      <ThemeProvider>
        <Screensaver onExit={() => {}} />
      </ThemeProvider>,
    );
    expect(view.getByTestId("ss-holiday-garland", { includeHiddenElements: true })).toBeTruthy();
    expect(view.getByTestId("ss-holiday-kicker")).toBeTruthy();
    expect(view.getByTestId("ss-clock")).toBeTruthy();
    expect(view.getByTestId("ss-date")).toBeTruthy();
  });

  it("exposes Auto / On / Off holiday chips inside Settings → Appearance", async () => {
    const view = render(
      <ThemeProvider>
        <SettingsPage />
      </ThemeProvider>,
    );

    expect(view.getByTestId("settings-holiday-theme-row")).toBeTruthy();
    fireEvent.press(view.getByTestId("settings-holiday-chip-on"));
    await waitFor(async () => {
      expect(await AsyncStorage.getItem(HOLIDAY_THEME_STORAGE_KEY)).toBe("on");
    });

    fireEvent.press(view.getByTestId("settings-holiday-chip-off"));
    await waitFor(async () => {
      expect(await AsyncStorage.getItem(HOLIDAY_THEME_STORAGE_KEY)).toBe("off");
    });
  });
});

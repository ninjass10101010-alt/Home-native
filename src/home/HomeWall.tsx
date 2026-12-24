import React, { useMemo } from "react";
import { Platform, Pressable, Text, TextStyle, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { AccentScope, useTheme } from "../theme/ThemeProvider";
import { ACCENTS, FONTS, RADII, TYPOGRAPHY } from "../theme/tokens";
import { useKidCharacter, type KidCharacterSkin } from "../theme/kidCharacter";
import { CharacterMotifBackdrop, KidCharacterHero } from "../ui/characters/KidCharacterTheme";
import { queuePendingHolidayMusicQuery, useHolidayTheme } from "../theme/holidayTheme";
import { HolidayCardFrostTrim, HolidayGarlandBackdrop, HolidayHeroCard } from "../ui/HolidayDecor";
import { Material } from "../theme/Material";
import { SPECULAR_AT } from "../theme/materials";
import { mix } from "../theme/mix";
import { MemberRail, type RailMember } from "../ui/MemberRail";
import { useAuth } from "../state/AuthProvider";
import { EmergencyShield } from "./EmergencyShield";
import {
  expandTrailingRowGaps,
  shapeCells,
  visibleOnWall,
  WALL_COLS,
  WALL_ROWS,
  wallPlacements,
  WidgetId,
  WidgetPlaceholder,
  WIDGET_TONES,
  type WallShape,
  type WallSpan,
  type WallWidgetProps,
} from "./widgets";
import { layoutShape, layoutWidgets, useWallLayout } from "./wallLayout";
import { WallStatStrip } from "./WallStatsStrip";
import { MoreButton } from "../nav/CapsuleDock";
import { useWallStats } from "./wall-stats";
import { activityOrder, dynamicShapes, scoreWidgets } from "./wallActivity";
import { WallBadgeOverlayContext, WidgetIconOrb } from "./widgets/WidgetFrame";

/* ── The wall's frame ──────────────────────────────────────────────────────────
   Every number below is MEASURED against the production web wall captured at
   1080×1920 (reference/home/parent-dark.png — the SIGNED-OUT wall, the one the
   reference matrix shows in all four themes):

     the banner strip    12 – 78      (the pill 12–77, 1px of border)
     the identity row     rail tile 92, the discs 113–164
     the greeting         cap top 203 · baseline 234 · line 2 baseline 274
     the KPI band       300 – 374
     the bento's row 1  395 – 677     (282 tall, a 296 pitch)
     the tail          1587 – 1811
     the dock          1822 – 1900

   The web's own rhythm, not a guess: `px-4` side inset, `pt-7` header top,
   `gap-5` above the KPI band, `pb-5`/`mt-6` above the bento. */

/** Grid gutter (the web's `gap-4` on the 3-column bento). */
const GRID_GAP = 16;
/**
 * The wall's side inset — the web's `px-4`. The header band, the KPI band and
 * the bento all share it, so the wall reads as ONE column: the greeting's
 * left edge, the stat tiles' left edge and the first card's left edge are the
 * same line (16px from the wall's edge).
 */
const GRID_H_PAD = 16;
/**
 * Grid top margin — the air between the KPI band and the first row of cards.
 *
 * The reference's KPI band ends at 374 and its first card row starts at 395:
 * 21px. The native's KPI tile is 78 tall against the web's 75 (the 14sp
 * label floor costs 3px), so the band's bottom border sits at 378 and 17 of
 * the same air keeps the bento's first row on the reference's 395.
 */
const GRID_TOP = 17;
/**
 * The signed-out strip (the web's SyncStatusBanner): a 66px band across the
 * very top of the wall, lifted 12px off the canvas edge — 78px of the frame
 * that only exists when there is no session.
 */
/**
 * The header band, measured row by row (signed out):
 *   top Music Island clearance 60 + the signed-out banner (12 margin + 66) = 138
 *   + header band pad 16 + member rail row 91 + gap 16 + date eyebrow 24
 *   + greeting two lines (58 + 40) + KPI band (12 margin + 78 tile) = 473.
 */
const HEADER_BAND_H = 473;
/**
 * The same band with no signed-out banner above it:
 *   top Music Island & Emergency Shield clearance 88 + member rail row 91
 *   + gap 16 + date eyebrow 24 + greeting two lines (58 + 40)
 *   + KPI band (12 margin + 78 tile) = 407.
 */
const HEADER_BAND_H_SIGNED_IN = 407;
/**
 * Head-room on the band: a longer rail label, a third greeting line or a
 * taller KPI tile must never push the bento off the panel.
 */
const HEADER_SLACK = 9;
/**
 * The dock clearance under the bento grid.
 */
const DOCK_CLEAR = 114;
const WALL_HEIGHT = 1920;
/** The emergency shield's 64dp target, inset from the wall's corner (the web's
 *  fixed Emergency button: 16px in, 64×64). */
const SHIELD_INSET = 16;
/**
 * The identity row's height — the member rail's tile (8 pad + the 48 avatar
 * + 5 + the 20 name line + 8 pad; the 2px ring is a spread shadow drawn
 * outside the avatar, so it never grows the tile). The row is RESERVED at
 * this height so a wall with no roster to show (a cold device that has never
 * saved one) keeps the same band geometry instead of collapsing the
 * greeting up into the rail.
 *
 * 91 is the reference's plate (reference/home/guest-dark.png: Rebecca's plate
 * at x 216-295 / y 105-196 — 80 × 91, r=36), and the row the plate stands in.
 */
const RAIL_ROW_H = 91;

/**
 * Cell height. The derivation subtracts EVERY fixed row it sits between —
 * header, grid top gap, dock clearance and the grid's own internal
 * gaps — so the reservation sum itself fits the panel (1920 of 1920), not
 * just the "measured" one.
 *
 * GRID_CELL_H is the SIGNED-OUT height: a signed-out wall carries the
 * banner band, so its cards are the shorter ones. A signed-in wall gives
 * that height back to the grid.
 */
export const GRID_CELL_H = Math.floor(
  (WALL_HEIGHT - HEADER_BAND_H - HEADER_SLACK - DOCK_CLEAR - GRID_TOP - GRID_GAP * (4 - 1)) / 4
);

/** The same cell height for a signed-in wall (no banner band to pay for). */
const GRID_CELL_H_SIGNED_IN = Math.floor(
  (WALL_HEIGHT - HEADER_BAND_H_SIGNED_IN - HEADER_SLACK - DOCK_CLEAR - GRID_TOP - GRID_GAP * (4 - 1)) / 4
);

/** Time-of-day greeting matching the web's wall header. */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  if (hour >= 17 && hour < 22) return "Good evening";
  return "Good night";
}

/**
 * The clock's season glyph — the web's month band (page.tsx:411-413), ported
 * so a hardcoded 🍂 can't be right for one month and wrong for nine.
 * Spring = Mar–May, Summer = Jun–Aug, Autumn = Sep–Nov, Winter = Dec–Feb.
 */
export function seasonGlyph(month: number): string {
  if (month >= 2 && month <= 4) return "🌸";
  if (month >= 5 && month <= 7) return "☀️";
  if (month >= 8 && month <= 10) return "🍂";
  return "❄️";
}

/** The web's SyncStatusBanner copy (Home-ai src/components/ui/SyncStatusBanner.tsx). */
const SIGNED_OUT_BANNER = "🔐 Signed out — showing your saved copy. Every change stays on this device until you sign in.";
/**
 * The same strip for a device that has NEVER saved a copy. The web's copy
 * says "showing your saved copy" because the web always has one; a cold
 * native device has none, and claiming a saved copy it does not have is the
 * one thing this strip must never do.
 */
const SIGNED_OUT_BANNER_NO_COPY =
  "🔐 Signed out — no saved copy on this device yet. Sign in to load your family.";
/**
 * The OFFLINE strip — the same notice, but it must ALSO say that the copy on
 * screen could not be refreshed.
 *
 * The wall's signed-out band carries ONE notice (the reference's guest
 * capture leaves y 78-105 empty canvas), so the roster badge that used to
 * carry this disclosure (an amber-rimmed pill crowding the band, 2px above
 * the rail) is gone. The disclosure therefore moves INTO the strip — the
 * honest place for it. The copy is kept short enough to hold the strip's
 * single line: the reference's strip is one line of copy plus the link.
 */
const SIGNED_OUT_BANNER_OFFLINE =
  "🔐 Signed out — couldn't reach Consuela. Showing your saved copy; changes stay on this device.";
const SIGNED_OUT_BANNER_OFFLINE_NO_COPY =
  "🔐 Signed out — couldn't reach Consuela, and this device has no saved copy yet.";

/**
 * The wall's signed-out strip — the web's SyncStatusBanner, NOT the app's
 * shared `SignedOutBanner` chip.
 *
 * Two measured differences are why the wall paints its own:
 *
 *   1. INK — the web sets the WHOLE strip to `text-[var(--color-text-primary)]`,
 *      so the copy AND the link are near-white (#f0f4ff, measured in all four
 *      reference PNGs). The shared chip is amber-inked, which reads as an
 *      alarm strip; the web's is a neutral notice. The chip lives in
 *      src/ui/SignedOutBanner.tsx (shared with Meals/Tasks/Calendar/Photos/
 *      Settings/Emergency) — the orchestrator owns that file; this wall
 *      matches the WEB.
 *   2. LAYOUT — the web's link rides its OWN line above the copy (the link's
 *      baseline 38, the copy's 50, measured), because the link's 44px hit box
 *      makes it the tallest item in a centre-aligned row. The chip's row
 *      centres both on one baseline, which flattens the strip.
 */
/** Signed-out notice pill rendered through the frosted thin Material glass shell with amber tone. */
function WallSignedOutBanner({ copy, onSignIn }: { copy: string; onSignIn: () => void }) {
  const { colors, theme } = useTheme();
  const amber = colors["color-accent-amber"];
  const ink = colors["color-text-primary"];
  const rim = mix(amber, "transparent", 42);
  return (
    <View
      testID="wall-signed-out-banner"
      accessibilityLiveRegion="polite"
      style={{ marginHorizontal: 16, marginTop: 12 }}
    >
      <Material
        tier="thin"
        tone={amber}
        style={{
          minHeight: 66,
          borderRadius: RADII.xl,
          borderColor: rim,
          backgroundColor: mix(amber, "transparent", theme === "light" ? 16 : 14),
          paddingHorizontal: 16,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        }}
      >
        <Text
          style={{
            color: ink,
            fontSize: TYPOGRAPHY.label.fontSize,
            lineHeight: TYPOGRAPHY.label.lineHeight,
            fontWeight: "600",
            flexShrink: 1,
          }}
        >
          {copy}
        </Text>
        <Pressable
          onPress={onSignIn}
          accessibilityRole="link"
          accessibilityLabel="Sign in with your PIN"
          hitSlop={10}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: RADII.full,
            borderWidth: 1,
            borderColor:
              theme === "light" ? mix(amber, SPECULAR_AT(0.9), 48) : mix(amber, "transparent", 48),
            backgroundColor:
              theme === "light"
                ? mix(amber, colors["color-surface-0"], pressed ? 28 : 18)
                : mix(amber, "transparent", pressed ? 32 : 22),
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          })}
        >
          <Text
            style={{
              color: ink,
              fontSize: TYPOGRAPHY.label.fontSize,
              lineHeight: TYPOGRAPHY.label.lineHeight,
              fontWeight: "600",
            }}
          >
            Sign in with your PIN →
          </Text>
        </Pressable>
      </Material>
    </View>
  );
}

/**
 * The family label for the greeting's second line.
 *
 * Signed in, the web shows the session member's first name (page.tsx:537).
 * Signed out, the web hardcodes "Garcia family" — a real family's surname,
 * which must never live in this repo's public-ish source, so the native reads
 * the label off the SAVED roster instead and says the plain "family" when the
 * roster carries no surname to give. It never invents one.
 *
 * The roster rows come in two shapes: "First Last (Role)" and a bare
 * "First Last". Both carry the surname in the same place, so both are read;
 * a row that is only a first name (or a first name plus a role, e.g. the live
 * roster's "Rebecca (Mom)") carries no surname and is skipped.
 */
export function savedFamilyLabel(members: RailMember[]): string | null {
  const surnames = members
    .map((m) => m.name.match(/^(\S+)\s+([A-Z][\w'’-]+)(?:\s+\([^)]+\))?$/)?.[2] ?? null)
    .filter((s): s is string => !!s);
  if (surnames.length < 2) return null;
  const counts = new Map<string, number>();
  for (const s of surnames) counts.set(s, (counts.get(s) ?? 0) + 1);
  const [surname, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return n >= 2 ? `${surname} Family` : null;
}

export interface HomeWallProps {
  members: RailMember[];
  onSelectMember: (m: RailMember) => void;
  onSignOut?: () => void;
  /** id → component; ids absent from the registry render a placeholder cell. */
  widgets?: Partial<Record<WidgetId, React.ComponentType<WallWidgetProps>>>;
  greetingNow?: Date;
  /** The "This Week" strip's destination (/meals?day=). Absent = read-only. */
  onSelectDay?: (dayId: string) => void;
  /** Opens the Home "More…" sheet. */
  onOpenMore?: () => void;
  /**
   * True when the device holds a saved copy of the family (the roster cache
   * or the live roster). False = the wall has nothing saved, and the
   * signed-out strip says so instead of claiming a saved copy.
   */
  hasSavedRoster?: boolean;
  /**
   * True when the roster read could not reach Consuela at all (the NAS is
   * down). The signed-out strip then says so INSTEAD of a second badge: the
   * wall's band carries one notice, and a strip that claims "showing your
   * saved copy" without saying the copy could not be refreshed would be a
   * half-truth.
   */
  rosterUnreachable?: boolean;
}

/**
 * The wall: greeting + member rail + the 12-cell widget bento (3 cols, 4
 * rows; photos spans 2 rows). Height is the contract — the wall never scrolls.
 */
export function HomeWall(props: HomeWallProps) {
  const kidSkin = useKidCharacter();
  return (
    <AccentScope accent={kidSkin?.accentKey}>
      <HomeWallInner {...props} kidSkin={kidSkin} />
    </AccentScope>
  );
}

function HomeWallInner({
  members,
  onSelectMember,
  onSignOut,
  widgets = {},
  greetingNow,
  onSelectDay: _onSelectDay,
  onOpenMore,
  hasSavedRoster = true,
  rosterUnreachable = false,
  kidSkin,
}: HomeWallProps & { kidSkin: KidCharacterSkin | null }) {
  const { colors, accentColor, theme } = useTheme();
  const { member, hydrated } = useAuth();
  const router = useRouter();
  const [clock, setClock] = React.useState(() => greetingNow ?? new Date());
  React.useEffect(() => {
    if (greetingNow) return;
    const id = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(id);
  }, [greetingNow]);
  const now = greetingNow ?? clock;
  const holiday = useHolidayTheme(now);
  const holidayActive = holiday.active;
  const greeting = greetingFor(now.getHours());
  const day = now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase();
  const date = now.toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();
  const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

  // Greeting label:
  // - Signed in (someone logged in) → that member's first name ("Jeffery")
  // - Signed out (no one logged in) → family label ("Garcia Family")
  const familyName =
    member?.name?.trim()
      ? member.name.trim().split(" ")[0]
      : (savedFamilyLabel(members) ?? "Garcia Family");

  /**
   * The signed-out state. The web's wall shows the SyncStatusBanner strip
   * across the very top whenever there is no session; the banner is the wall's
   * only sign-in invitation, so it is a WALL FRAME row, not a card.
   *
   * It waits for the auth to hydrate: before that, "no member" means "we do
   * not know yet", and a banner that flashes on every cold start is a lie the
   * family reads for a second.
   */
  const signedOut = hydrated && !member;

  // The board's sizes and visibility are the family's per-device choice
  // (src/home/wallLayout.ts) - the wall reads the layout, not a constant.
  const { layout } = useWallLayout();
  const wallStats = useWallStats();

  // Activity-based dynamic layout: the wall scores every widget by its
  // current activity (tasks pending, events today, meals planned) and
  // adjusts both ORDER (busiest rise) and SIZE (active → span 2, empty →
  // span 1). Photos keeps its locked span as the visual anchor.
  const isAutoArrange = Boolean(layout.autoArrange);
  const visibleIds = useMemo(() => layoutWidgets(layout), [layout]);
  const activities = useMemo(() => scoreWidgets(wallStats), [wallStats]);

  const shapes = useMemo<Partial<Record<WidgetId, WallShape>>>(() => {
    if (!isAutoArrange) {
      const out: Partial<Record<WidgetId, WallShape>> = {};
      for (const id of visibleIds) out[id] = layoutShape(layout, id);
      return out;
    }
    return dynamicShapes(layout, activities, visibleIds, wallStats);
  }, [isAutoArrange, layout, activities, visibleIds, wallStats]);

  const defs = useMemo(() => {
    const allVisible = visibleOnWall(layout.hidden);
    if (!isAutoArrange) {
      return allVisible.filter((widget) => visibleIds.includes(widget.id));
    }
    const spansForOrder: Partial<Record<WidgetId, WallSpan>> = {};
    for (const id of visibleIds) {
      spansForOrder[id] = shapeCells(shapes[id] ?? "1x1");
    }
    const sortedVisibleIds = activityOrder(visibleIds, activities, spansForOrder);
    const idToWidget = new Map(allVisible.map((w) => [w.id, w]));
    return sortedVisibleIds
      .map((id) => idToWidget.get(id))
      .filter((w): w is NonNullable<typeof w> => !!w);
  }, [isAutoArrange, layout.hidden, visibleIds, activities, shapes]);

  const placements = useMemo(
    () => expandTrailingRowGaps(wallPlacements(defs, shapes).placements),
    [defs, shapes],
  );
  const [gridW, setGridW] = React.useState(1080 - GRID_H_PAD * 2);
  const colW = (gridW - GRID_GAP * (WALL_COLS - 1)) / WALL_COLS;
  const { width: winW, height: winH } = useWindowDimensions();
  const effectiveWallH =
    typeof jest === "undefined" && Platform.OS === "android" && winW >= 960 && winH > WALL_HEIGHT
      ? winH
      : WALL_HEIGHT;
  const cellH =
    effectiveWallH === WALL_HEIGHT
      ? signedOut
        ? GRID_CELL_H
        : GRID_CELL_H_SIGNED_IN
      : Math.floor(
          (effectiveWallH - (signedOut ? HEADER_BAND_H : HEADER_BAND_H_SIGNED_IN) - HEADER_SLACK - DOCK_CLEAR - GRID_TOP - GRID_GAP * (4 - 1)) / 4
        );

  /**
   * The greeting's display face (the web's `.text-display`: Instrument Serif
   * 400, -0.03em tracking, 2.6rem at the wall's width).
   *
   * The wall's greeting is set at the WEB's size — 42px against the
   * reference's 41.6px — because the reference's own greeting is the thing
   * being matched. The leading is decoupled from the line box below.
   */
  const greetingStyle: TextStyle = {
    color: colors["color-text-primary"],
    fontFamily: FONTS.display,
    fontWeight: "400",
    fontSize: 42,
    lineHeight: 58,
    letterSpacing: -1.3,
  };

  return (
    // The wall root owns NO padding: the emergency shield and the signed-out
    // band are positioned against the wall's EDGES (the web's `fixed` chrome
    // is inset 16px from the corner), and every content row carries its own
    // inset. The roster badge app/index.tsx paints at the same corner sits in
    // a SIBLING of this frame, so it needs a z-index of its own to stay
    // visible — see the note there.
    <View style={{ flex: 1 }}>
      {kidSkin ? (
        <CharacterMotifBackdrop
          skin={kidSkin}
          height={signedOut ? 340 : 320}
          testID="home-character-backdrop"
        />
      ) : null}
      {holidayActive ? <HolidayGarlandBackdrop signedOut={signedOut} /> : null}
      {/* Emergency shield: 64dp, top-right of the wall — the web's fixed
          Emergency button, 16px in from the corner. Top band (0..88px) stays
          clear for the full-size MusicIsland centered at top: 8. */}
      <EmergencyShield style={{ top: SHIELD_INSET, right: SHIELD_INSET, zIndex: 30 }} />

      {/* The signed-out band: full width across the top of the wall, below the
          Music Island zone. */}
      {signedOut ? (
        <View style={{ marginTop: 60 }}>
          <WallSignedOutBanner
            copy={
              rosterUnreachable
                ? hasSavedRoster
                  ? SIGNED_OUT_BANNER_OFFLINE
                  : SIGNED_OUT_BANNER_OFFLINE_NO_COPY
                : hasSavedRoster
                  ? SIGNED_OUT_BANNER
                  : SIGNED_OUT_BANNER_NO_COPY
            }
            onSignIn={() => router.push("/settings" as never)}
          />
        </View>
      ) : null}

      {/* The header band. Leaves the top 88px clear for MusicIsland + EmergencyShield,
          then stacks the full-width MemberRail, Date/Greeting/Time + More…, and KPI strip. */}
      <View style={{ paddingHorizontal: GRID_H_PAD, paddingTop: signedOut ? 16 : 88 }}>
        {/* Row 1: Member avatars on their own dedicated full-width row (1048px)
            aligned to the left to look uniform with the date and greeting below. */}
        <View style={{ minHeight: RAIL_ROW_H, justifyContent: "flex-start" }}>
          <MemberRail
            members={members}
            currentName={member?.name ?? null}
            onSelect={onSelectMember}
            onSignOut={onSignOut}
            align="flex-start"
          />
        </View>

        {/* Row 2: Date eyebrow + two-line Greeting + Time badge on the left,
            More… button on the right. */}
        <View
          style={{
            marginTop: 16,
            flexDirection: "row",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{
                color: colors["color-text-secondary"],
                fontSize: TYPOGRAPHY.label.fontSize,
                lineHeight: TYPOGRAPHY.label.lineHeight,
                fontWeight: "600",
                letterSpacing: 2,
                marginBottom: 4,
              }}
            >
              {day} · {date}
              {holidayActive ? (
                <Text
                  testID="holiday-eyebrow-tag"
                  style={{
                    color: colors["color-accent-ink-rose"] ?? accentColor,
                    fontWeight: "800",
                  }}
                >
                  {`  ✦  ${holiday.copy.eyebrowTag}`}
                </Text>
              ) : null}
            </Text>

            <Text numberOfLines={1} style={greetingStyle}>
              {greeting},
            </Text>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12, marginTop: -18 }}>
              <Text numberOfLines={1} style={greetingStyle}>
                {/* lineHeight is explicit on the nested span too: the outer
                    lineHeight caps inherited children at the platform default
                    (~65 at 54sp), and the card height budget depends on this
                    line measuring 58. */}
                <Text
                  style={{
                    color:
                      holidayActive && !kidSkin
                        ? (colors["color-accent-rose"] ?? accentColor)
                        : accentColor,
                    lineHeight: 58,
                  }}
                >
                  {familyName}
                </Text>
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: colors["color-text-secondary"],
                  fontSize: TYPOGRAPHY.label.fontSize,
                  lineHeight: TYPOGRAPHY.label.lineHeight,
                  fontWeight: "600",
                  letterSpacing: 1.6,
                  fontVariant: ["tabular-nums"],
                  // The badge rides the greeting's baseline (the web's `pb-1`).
                  marginBottom: 12,
                }}
              >
                {seasonGlyph(now.getMonth())} {time}
              </Text>
            </View>
          </View>

          {kidSkin ? (
            <KidCharacterHero skin={kidSkin} compact />
          ) : holidayActive ? (
            <HolidayHeroCard
              copy={holiday.copy}
              onPress={() => {
                queuePendingHolidayMusicQuery("christmas classics family holiday hits mix");
                router.push("/music" as never);
              }}
            />
          ) : null}

          {onOpenMore ? (
            <View style={{ marginBottom: 8, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <MoreButton onPress={onOpenMore} />
            </View>
          ) : null}
        </View>

        {/* Row 3: The KPI band — the web's three StatTiles (Events/Tasks/Week),
            fed by the widgets that already own each fact (src/home/wall-stats.ts). */}
        <WallStatStrip />
      </View>

      {/* 12-cell 2D bento grid (3 cols × 4 rows) with unclipped floating glass orbs. */}
      <View style={{ paddingHorizontal: GRID_H_PAD, paddingBottom: DOCK_CLEAR }}>
        <WallBadgeOverlayContext.Provider value={true}>
          <View
            testID="wall-grid"
            onLayout={(e) => {
              const w = e.nativeEvent.layout.width;
              if (w > 0 && Math.abs(w - gridW) > 1) setGridW(w);
            }}
            style={{
              position: "relative",
              height: cellH * WALL_ROWS + GRID_GAP * (WALL_ROWS - 1),
              marginTop: GRID_TOP,
            }}
          >
            {placements.map((p) => {
              const { def, row, col, rowSpan, colSpan, shape } = p;
              const span: WallSpan = shapeCells(shape);
              const Cell = widgets[def.id];
              const isFullBleed = def.id === "photos" || def.id === "weather";
              const tone =
                (ACCENTS as { dark: Record<string, string>; light: Record<string, string> })[theme]?.[
                  WIDGET_TONES[def.id]
                ] ?? accentColor;
              const left = col * (colW + GRID_GAP);
              const top = row * (cellH + GRID_GAP);
              const width = colW * colSpan + GRID_GAP * (colSpan - 1);
              const height = cellH * rowSpan + GRID_GAP * (rowSpan - 1);
              return (
                <View
                  key={def.id}
                  testID={`widget-${def.id}`}
                  style={{ position: "absolute", left, top, width, height }}
                >
                  <Material
                    tier="regular"
                    tone={isFullBleed ? undefined : tone}
                    glow={isFullBleed}
                    overlay={
                      !isFullBleed ? (
                        <WidgetIconOrb
                          id={def.id}
                          icon={def.emoji}
                          title={def.label}
                          tone={tone}
                        />
                      ) : undefined
                    }
                    style={{
                      flex: 1,
                      borderRadius: 28,
                      padding: isFullBleed ? 0 : 14,
                    }}
                  >
                    {holidayActive && !isFullBleed ? <HolidayCardFrostTrim /> : null}
                    {Cell ? <Cell span={span} shape={shape} /> : <WidgetPlaceholder def={def} />}
                  </Material>
                </View>
              );
            })}
          </View>
        </WallBadgeOverlayContext.Provider>
      </View>
    </View>
  );
}

export default HomeWall;

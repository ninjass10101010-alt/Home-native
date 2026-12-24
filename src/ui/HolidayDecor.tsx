import React from "react";
import { Pressable, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Circle, Ellipse, G, Line, Path } from "react-native-svg";
import { useTheme } from "../theme/ThemeProvider";
import { Material } from "../theme/Material";
import { SPECULAR_AT } from "../theme/materials";
import { mix } from "../theme/mix";
import { FONTS, MIN_TARGET_DP, RADII, TOKENS, TYPOGRAPHY } from "../theme/tokens";
import { hapticTap } from "../theme/haptics";
import type { HolidayOccasionCopy } from "../theme/holidayTheme";

/**
 * "Warm Glass Noel" — Artisanal Christmas & Holiday decor layer for Consuela.
 *
 * Zero raw hex/rgb literals: every tone is mixed dynamically from the semantic
 * Warm Glass token palette so Light, Dark, and High-Contrast Boost modes stay
 * balanced and `npm run tokens:check` passes cleanly.
 */

interface HolidayPalette {
  spruce: string;
  spruceDeep: string;
  spruceBright: string;
  holly: string;
  hollyDeep: string;
  hollyInk: string;
  gold: string;
  goldWarm: string;
  cream: string;
  ice: string;
  snow: string;
  cord: string;
}

export function resolveHolidayPalette(
  colors: Record<string, string>,
  mode: "light" | "dark",
): HolidayPalette {
  const spruceBright = colors["color-accent-mint"];
  const spruce = mix(spruceBright, colors["color-surface-1"], mode === "light" ? 76 : 62);
  const spruceDeep = mix(
    colors["color-accent-ink-mint"] ?? spruceBright,
    colors["color-surface-0"],
    mode === "light" ? 80 : 46,
  );
  const holly = colors["color-accent-rose"];
  const hollyDeep = colors["color-monster-knot-red"] ?? holly;
  const hollyInk = colors["color-accent-ink-rose"] ?? holly;
  const gold = colors["color-accent-amber"];
  const goldWarm = colors["color-monster-star-warm"] ?? gold;
  const cream = colors["color-monster-star-cream"] ?? colors["color-primary-foreground"];
  const snow = colors["color-primary-foreground"];
  const ice = mix(colors["color-accent-cyan"], snow, mode === "light" ? 38 : 52);
  const cord = mix(spruceDeep, colors["color-surface-3"], 58);

  return {
    spruce,
    spruceDeep,
    spruceBright,
    holly,
    hollyDeep,
    hollyInk,
    gold,
    goldWarm,
    cream,
    ice,
    snow,
    cord,
  };
}

/** 6-point geometric crystal snowflake with cross-bar tips. */
function CrystalSnowflake({
  cx,
  cy,
  r,
  color,
  opacity,
}: {
  cx: number;
  cy: number;
  r: number;
  color: string;
  opacity: number;
}) {
  const arm = r;
  const diagX = r * 0.866;
  const diagY = r * 0.5;
  const tip = r * 0.34;
  return (
    <G opacity={opacity}>
      <Line x1={cx} y1={cy - arm} x2={cx} y2={cy + arm} stroke={color} strokeWidth={1.35} strokeLinecap="round" />
      <Line
        x1={cx - diagX}
        y1={cy - diagY}
        x2={cx + diagX}
        y2={cy + diagY}
        stroke={color}
        strokeWidth={1.35}
        strokeLinecap="round"
      />
      <Line
        x1={cx - diagX}
        y1={cy + diagY}
        x2={cx + diagX}
        y2={cy - diagY}
        stroke={color}
        strokeWidth={1.35}
        strokeLinecap="round"
      />
      {/* Top & bottom crystal chevrons */}
      <Path
        d={`M ${cx - tip} ${cy - arm * 0.62} L ${cx} ${cy - arm * 0.42} L ${cx + tip} ${cy - arm * 0.62}`}
        stroke={color}
        strokeWidth={1.1}
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d={`M ${cx - tip} ${cy + arm * 0.62} L ${cx} ${cy + arm * 0.42} L ${cx + tip} ${cy + arm * 0.62}`}
        stroke={color}
        strokeWidth={1.1}
        strokeLinecap="round"
        fill="none"
      />
      <Circle cx={cx} cy={cy} r={1.8} fill={color} />
    </G>
  );
}

/** 4-point Bethlehem starlight sparkle. */
function StarSparkle({
  cx,
  cy,
  r,
  color,
  opacity = 0.75,
}: {
  cx: number;
  cy: number;
  r: number;
  color: string;
  opacity?: number;
}) {
  const k = r * 0.26;
  const d = [
    `M ${cx} ${cy - r}`,
    `Q ${cx + k} ${cy - k} ${cx + r} ${cy}`,
    `Q ${cx + k} ${cy + k} ${cx} ${cy + r}`,
    `Q ${cx - k} ${cy + k} ${cx - r} ${cy}`,
    `Q ${cx - k} ${cy - k} ${cx} ${cy - r}`,
    "Z",
  ].join(" ");
  return <Path d={d} fill={color} opacity={opacity} />;
}

/** Feathered evergreen fir-needle cluster seated along a catenary swag. */
function PineBoughCluster({
  x,
  y,
  angle,
  palette,
}: {
  x: number;
  y: number;
  angle: number;
  palette: HolidayPalette;
}) {
  return (
    <G transform={`translate(${x}, ${y}) rotate(${angle})`}>
      {/* Shadow fir layer */}
      <Path
        d="M -28 -2 Q -10 -12 12 -4 Q 26 2 32 8 Q 10 10 -12 7 Z"
        fill={palette.spruceDeep}
        opacity={0.9}
      />
      <Path
        d="M -24 2 Q -6 14 18 10 Q 28 7 30 2 Q 8 -2 -14 -1 Z"
        fill={palette.spruce}
        opacity={0.94}
      />
      {/* Sunlit / fairy-lit needle highlights */}
      <Line x1={-18} y1={-1} x2={-6} y2={-8} stroke={palette.spruceBright} strokeWidth={1.6} strokeLinecap="round" opacity={0.65} />
      <Line x1={-8} y1={1} x2={6} y2={-7} stroke={palette.spruceBright} strokeWidth={1.6} strokeLinecap="round" opacity={0.7} />
      <Line x1={4} y1={2} x2={18} y2={-5} stroke={palette.spruceBright} strokeWidth={1.5} strokeLinecap="round" opacity={0.65} />
      <Line x1={-12} y1={3} x2={2} y2={10} stroke={palette.spruceBright} strokeWidth={1.5} strokeLinecap="round" opacity={0.55} />
      <Line x1={2} y1={4} x2={16} y2={10} stroke={palette.spruceBright} strokeWidth={1.5} strokeLinecap="round" opacity={0.6} />
    </G>
  );
}

/** Botanical 3-leaf holly & crimson berry rosette at swag anchor points. */
function HollyCluster({
  x,
  y,
  palette,
  scale = 1,
}: {
  x: number;
  y: number;
  palette: HolidayPalette;
  scale?: number;
}) {
  return (
    <G transform={`translate(${x}, ${y}) scale(${scale})`}>
      <Path
        d="M 0 0 C -8 -10 -18 -10 -22 -2 C -15 4 -8 6 0 2 Z"
        fill={palette.spruceDeep}
      />
      <Path
        d="M 0 0 C 8 -10 18 -10 22 -2 C 15 4 8 6 0 2 Z"
        fill={palette.spruce}
      />
      <Path
        d="M 0 1 C -6 9 -5 17 0 21 C 5 17 6 9 0 1 Z"
        fill={palette.spruce}
      />
      <Line x1={-2} y1={0} x2={-15} y2={-3} stroke={palette.spruceBright} strokeWidth={1} opacity={0.6} />
      <Line x1={2} y1={0} x2={15} y2={-3} stroke={palette.spruceBright} strokeWidth={1} opacity={0.6} />
      {/* 3 crimson holly berries + specular dots */}
      <Circle cx={-4.2} cy={-1.5} r={4.2} fill={palette.holly} />
      <Circle cx={4.2} cy={-1.2} r={4} fill={palette.hollyDeep} />
      <Circle cx={0} cy={3.5} r={4.3} fill={palette.holly} />
      <Circle cx={-5.4} cy={-2.8} r={1.2} fill={palette.snow} opacity={0.85} />
      <Circle cx={3} cy={-2.4} r={1.1} fill={palette.snow} opacity={0.78} />
      <Circle cx={-1.2} cy={2.1} r={1.2} fill={palette.snow} opacity={0.85} />
    </G>
  );
}

/** Warm-glass fairy-light bulb with ambient bloom and tungsten filament core. */
function FairyBulb({
  x,
  y,
  color,
  palette,
  tilt = 0,
}: {
  x: number;
  y: number;
  color: string;
  palette: HolidayPalette;
  tilt?: number;
}) {
  return (
    <G transform={`translate(${x}, ${y}) rotate(${tilt})`}>
      {/* Soft radial bokeh glow */}
      <Circle cx={0} cy={8} r={15} fill={color} opacity={0.18} />
      <Circle cx={0} cy={8} r={9} fill={color} opacity={0.32} />
      {/* Brass socket cap */}
      <Path d="M -2.5 0 L 2.5 0 L 2 3.4 L -2 3.4 Z" fill={palette.gold} />
      {/* Blown-glass teardrop bulb */}
      <Ellipse cx={0} cy={8.2} rx={4.4} ry={5.8} fill={color} />
      {/* Hot filament & glass glint */}
      <Ellipse cx={-1.1} cy={6.8} rx={1.6} ry={2.4} fill={palette.cream} opacity={0.92} />
    </G>
  );
}

/** Hanging blown-glass bauble ornament suspended on a fine gold thread. */
function GlassBauble({
  x,
  anchorY,
  drop,
  r,
  bodyColor,
  bandColor,
  palette,
}: {
  x: number;
  anchorY: number;
  drop: number;
  r: number;
  bodyColor: string;
  bandColor: string;
  palette: HolidayPalette;
}) {
  const cy = anchorY + drop + r;
  const capTop = cy - r - 3.5;
  return (
    <G>
      <Line
        x1={x}
        y1={anchorY}
        x2={x}
        y2={capTop}
        stroke={palette.goldWarm}
        strokeWidth={1.15}
        opacity={0.78}
      />
      {/* Soft ambient ornament halo */}
      <Circle cx={x} cy={cy} r={r * 1.45} fill={bodyColor} opacity={0.14} />
      {/* Brass crown cap */}
      <Path
        d={`M ${x - 3.2} ${capTop} L ${x + 3.2} ${capTop} L ${x + 2.6} ${cy - r + 0.8} L ${x - 2.6} ${cy - r + 0.8} Z`}
        fill={palette.gold}
      />
      {/* Main blown-glass sphere */}
      <Circle cx={x} cy={cy} r={r} fill={bodyColor} />
      {/* Decorative equatorial band */}
      <Line
        x1={x - r * 0.94}
        y1={cy}
        x2={x + r * 0.94}
        y2={cy}
        stroke={bandColor}
        strokeWidth={2.2}
        strokeLinecap="round"
        opacity={0.88}
      />
      {/* Specular crescent highlight */}
      <Path
        d={`M ${x - r * 0.56} ${cy - r * 0.48} A ${r * 0.72} ${r * 0.72} 0 0 1 ${x - r * 0.12} ${cy - r * 0.72}`}
        stroke={palette.snow}
        strokeWidth={2}
        strokeLinecap="round"
        fill="none"
        opacity={0.86}
      />
      <Circle cx={x - r * 0.42} cy={cy - r * 0.24} r={1.4} fill={palette.snow} opacity={0.75} />
    </G>
  );
}

/**
 * Architectural top evergreen & warm-glass fairy-light backdrop.
 *
 * Shaped as two asymmetric catenary swags that frame the top-center MusicIsland
 * (`x: 356..724`) and stop cleanly short of the top-right EmergencyShield
 * (`x: 1000..1064`) on the Home wall, while adding a central Bethlehem star
 * crest on the full-bleed ambient Screensaver.
 */
export function HolidayGarlandBackdrop({
  signedOut = false,
  variant = "wall",
  forceDark = false,
  testID = "holiday-garland-backdrop",
}: {
  signedOut?: boolean;
  variant?: "wall" | "screensaver";
  forceDark?: boolean;
  testID?: string;
}) {
  const { colors: liveColors, theme: liveTheme, boost } = useTheme();
  const effectiveTheme = forceDark ? "dark" : liveTheme;
  const effectiveColors = forceDark ? TOKENS.dark : liveColors;
  const palette = resolveHolidayPalette(effectiveColors, effectiveTheme);

  const height = variant === "screensaver" ? 310 : signedOut ? 356 : 326;
  const washTopAlpha = boost ? 7 : effectiveTheme === "light" ? 13 : 16;
  const washMidAlpha = boost ? 4 : effectiveTheme === "light" ? 8 : 10;
  // When signed out, WallSignedOutBanner occupies y: 72..138 across the top of
  // the wall, so the swag curves & suspended glass baubles tuck higher (y <= 64)
  // to frame the banner cleanly without overlapping its top border, and the right
  // anchor stops at x=968 so EmergencyShield (x: 1000..1064) has generous air.
  const compactTop = variant === "wall" && signedOut;
  const leftCtrlY = compactTop ? 50 : 78;
  const rightCtrlY = compactTop ? 48 : 74;
  const boughLift = compactTop ? -14 : 0;
  const dropScale = compactTop ? 0.35 : 0.85;

  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height,
        overflow: "hidden",
      }}
    >
      <LinearGradient
        colors={[
          mix(palette.holly, "transparent", washTopAlpha),
          mix(palette.gold, "transparent", washMidAlpha),
          mix(palette.spruce, "transparent", 0),
        ]}
        start={{ x: 0.12, y: 0 }}
        end={{ x: 0.78, y: 1 }}
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      />

      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 1080 340"
        preserveAspectRatio="xMidYMin slice"
      >
        {/* Distant warm-glass hearth bokeh orbs */}
        <Circle cx={112} cy={46} r={78} fill={palette.gold} opacity={effectiveTheme === "light" ? 0.08 : 0.09} />
        <Circle cx={284} cy={28} r={62} fill={palette.holly} opacity={effectiveTheme === "light" ? 0.06 : 0.08} />
        <Circle cx={540} cy={24} r={68} fill={palette.gold} opacity={effectiveTheme === "light" ? 0.07 : 0.08} />
        <Circle cx={836} cy={42} r={74} fill={palette.gold} opacity={effectiveTheme === "light" ? 0.08 : 0.09} />
        <Circle cx={936} cy={74} r={54} fill={palette.spruceBright} opacity={effectiveTheme === "light" ? 0.06 : 0.07} />

        {/* Left & Right evergreen catenary bough spines */}
        <Path
          d={`M -14 6 Q 170 ${leftCtrlY} 356 10`}
          stroke={palette.spruceDeep}
          strokeWidth={8}
          strokeLinecap="round"
          fill="none"
          opacity={0.92}
        />
        <Path
          d={`M -14 6 Q 170 ${leftCtrlY} 356 10`}
          stroke={palette.cord}
          strokeWidth={2.2}
          strokeLinecap="round"
          fill="none"
        />

        {/* Center golden starlight arch & evergreen crown */}
        <Path
          d={variant === "screensaver" ? "M 356 10 Q 540 50 724 10" : "M 356 10 Q 540 30 724 10"}
          stroke={palette.spruceDeep}
          strokeWidth={variant === "screensaver" ? 6 : 4.5}
          strokeLinecap="round"
          fill="none"
          opacity={0.72}
        />
        <Path
          d={variant === "screensaver" ? "M 356 10 Q 540 50 724 10" : "M 356 10 Q 540 30 724 10"}
          stroke={palette.goldWarm}
          strokeWidth={1.6}
          strokeDasharray="6 4"
          strokeLinecap="round"
          fill="none"
          opacity={0.85}
        />

        <Path
          d={`M 724 10 Q 848 ${rightCtrlY} 968 8`}
          stroke={palette.spruceDeep}
          strokeWidth={8}
          strokeLinecap="round"
          fill="none"
          opacity={0.92}
        />
        <Path
          d={`M 724 10 Q 848 ${rightCtrlY} 968 8`}
          stroke={palette.cord}
          strokeWidth={2.2}
          strokeLinecap="round"
          fill="none"
        />

        {/* Left swag fir-needle clusters */}
        <PineBoughCluster x={38} y={17 + Math.round(boughLift * 0.35)} angle={12} palette={palette} />
        <PineBoughCluster x={94} y={31 + Math.round(boughLift * 0.75)} angle={8} palette={palette} />
        <PineBoughCluster x={156} y={40 + boughLift} angle={2} palette={palette} />
        <PineBoughCluster x={216} y={39 + boughLift} angle={-4} palette={palette} />
        <PineBoughCluster x={274} y={30 + Math.round(boughLift * 0.75)} angle={-10} palette={palette} />
        <PineBoughCluster x={326} y={17 + Math.round(boughLift * 0.35)} angle={-14} palette={palette} />

        {/* Center mini crown evergreen clusters */}
        <PineBoughCluster x={456} y={variant === "screensaver" ? 26 : 16} angle={5} palette={palette} />
        <PineBoughCluster x={624} y={variant === "screensaver" ? 26 : 16} angle={-5} palette={palette} />

        {/* Right swag fir-needle clusters (stops at x=968, well clear of EmergencyShield at x>=1000) */}
        <PineBoughCluster x={756} y={19 + Math.round(boughLift * 0.4)} angle={13} palette={palette} />
        <PineBoughCluster x={804} y={32 + Math.round(boughLift * 0.85)} angle={6} palette={palette} />
        <PineBoughCluster x={852} y={38 + boughLift} angle={0} palette={palette} />
        <PineBoughCluster x={900} y={31 + Math.round(boughLift * 0.8)} angle={-8} palette={palette} />
        <PineBoughCluster x={942} y={18 + Math.round(boughLift * 0.35)} angle={-14} palette={palette} />

        {/* Suspended blown-glass ornaments */}
        <GlassBauble
          x={146}
          anchorY={40 + boughLift}
          drop={Math.round(18 * dropScale)}
          r={compactTop ? 10.5 : 12}
          bodyColor={palette.holly}
          bandColor={palette.goldWarm}
          palette={palette}
        />
        <GlassBauble
          x={256}
          anchorY={32 + Math.round(boughLift * 0.8)}
          drop={Math.round(12 * dropScale)}
          r={compactTop ? 7.5 : 8.5}
          bodyColor={palette.spruce}
          bandColor={palette.gold}
          palette={palette}
        />
        <GlassBauble
          x={780}
          anchorY={27 + Math.round(boughLift * 0.65)}
          drop={Math.round(12 * dropScale)}
          r={compactTop ? 7.5 : 8.5}
          bodyColor={palette.ice}
          bandColor={palette.snow}
          palette={palette}
        />
        <GlassBauble
          x={852}
          anchorY={38 + boughLift}
          drop={Math.round(17 * dropScale)}
          r={compactTop ? 10 : 11.5}
          bodyColor={palette.gold}
          bandColor={palette.holly}
          palette={palette}
        />

        {/* Warm fairy-light bulbs nestled along the boughs */}
        <FairyBulb x={58} y={23 + Math.round(boughLift * 0.5)} color={palette.gold} palette={palette} tilt={8} />
        <FairyBulb x={114} y={35 + Math.round(boughLift * 0.85)} color={palette.holly} palette={palette} tilt={4} />
        <FairyBulb x={186} y={42 + boughLift} color={palette.cream} palette={palette} tilt={0} />
        <FairyBulb x={232} y={37 + Math.round(boughLift * 0.9)} color={palette.spruceBright} palette={palette} tilt={-6} />
        <FairyBulb x={298} y={23 + Math.round(boughLift * 0.5)} color={palette.gold} palette={palette} tilt={-10} />

        {/* Center crown bulbs & Bethlehem star crest */}
        <FairyBulb x={418} y={variant === "screensaver" ? 20 : 13} color={palette.gold} palette={palette} tilt={4} />
        <FairyBulb x={662} y={variant === "screensaver" ? 20 : 13} color={palette.gold} palette={palette} tilt={-4} />
        <G>
          <Circle cx={540} cy={variant === "screensaver" ? 32 : 22} r={19} fill={palette.gold} opacity={0.18} />
          <StarSparkle cx={540} cy={variant === "screensaver" ? 32 : 22} r={13} color={palette.gold} opacity={0.94} />
          <StarSparkle cx={540} cy={variant === "screensaver" ? 32 : 22} r={6.5} color={palette.cream} opacity={0.98} />
        </G>

        <FairyBulb x={744} y={17 + Math.round(boughLift * 0.35)} color={palette.gold} palette={palette} tilt={9} />
        <FairyBulb x={798} y={31 + Math.round(boughLift * 0.8)} color={palette.holly} palette={palette} tilt={5} />
        <FairyBulb x={828} y={37 + boughLift} color={palette.cream} palette={palette} tilt={0} />
        <FairyBulb x={886} y={34 + Math.round(boughLift * 0.85)} color={palette.spruceBright} palette={palette} tilt={-5} />
        <FairyBulb x={932} y={22 + Math.round(boughLift * 0.45)} color={palette.gold} palette={palette} tilt={-9} />

        {/* Botanical holly & crimson berry rosettes at swag anchors */}
        <HollyCluster x={22} y={12} palette={palette} scale={0.92} />
        <HollyCluster x={356} y={11} palette={palette} scale={0.9} />
        <HollyCluster x={724} y={11} palette={palette} scale={0.9} />
        <HollyCluster x={966} y={11} palette={palette} scale={0.9} />

        {/* Crisp vector snowflakes & Bethlehem sparkles in open header air */}
        <CrystalSnowflake
          cx={56}
          cy={186}
          r={11}
          color={effectiveTheme === "light" ? palette.ice : palette.snow}
          opacity={effectiveTheme === "light" ? 0.42 : 0.24}
        />
        <CrystalSnowflake
          cx={478}
          cy={158}
          r={9.5}
          color={effectiveTheme === "light" ? palette.ice : palette.snow}
          opacity={effectiveTheme === "light" ? 0.38 : 0.2}
        />
        <CrystalSnowflake
          cx={644}
          cy={176}
          r={12}
          color={effectiveTheme === "light" ? palette.ice : palette.snow}
          opacity={effectiveTheme === "light" ? 0.4 : 0.22}
        />
        <CrystalSnowflake
          cx={944}
          cy={162}
          r={10.5}
          color={effectiveTheme === "light" ? palette.ice : palette.snow}
          opacity={effectiveTheme === "light" ? 0.4 : 0.22}
        />
        <CrystalSnowflake
          cx={1028}
          cy={208}
          r={8.5}
          color={effectiveTheme === "light" ? palette.ice : palette.snow}
          opacity={effectiveTheme === "light" ? 0.36 : 0.18}
        />

        <StarSparkle cx={396} cy={170} r={6.5} color={palette.gold} opacity={0.44} />
        <StarSparkle cx={586} cy={156} r={7.5} color={palette.gold} opacity={0.46} />
        <StarSparkle cx={724} cy={168} r={6} color={palette.holly} opacity={0.34} />
        <StarSparkle cx={896} cy={182} r={7} color={palette.gold} opacity={0.42} />
      </Svg>
    </View>
  );
}

/** Handcrafted vector Noel evergreen wreath & Bethlehem gold star medallion. */
function NoelWreathMedallion({ palette }: { palette: HolidayPalette }) {
  return (
    <Svg width={40} height={40} viewBox="0 0 40 40">
      {/* Soft warm gold center glow */}
      <Circle cx={20} cy={20} r={17} fill={palette.gold} opacity={0.14} />
      {/* Evergreen wreath ring */}
      <Circle cx={20} cy={20} r={13.5} stroke={palette.spruceDeep} strokeWidth={6} fill="none" />
      <Circle
        cx={20}
        cy={20}
        r={13.5}
        stroke={palette.spruce}
        strokeWidth={4.2}
        strokeDasharray="6 3"
        fill="none"
      />
      <Circle
        cx={20}
        cy={20}
        r={13.5}
        stroke={palette.spruceBright}
        strokeWidth={1.6}
        strokeDasharray="3 6"
        fill="none"
        opacity={0.75}
      />
      {/* Four cardinal holly berries */}
      <Circle cx={20} cy={6.5} r={2.3} fill={palette.holly} />
      <Circle cx={33.5} cy={20} r={2.3} fill={palette.holly} />
      <Circle cx={6.5} cy={20} r={2.3} fill={palette.holly} />
      {/* Bottom crimson ribbon bow */}
      <Path d="M 16 32 L 12 37 L 17 36 L 20 33.5 L 23 36 L 28 37 L 24 32 Z" fill={palette.hollyDeep} />
      <Circle cx={20} cy={32.5} r={2.6} fill={palette.holly} />
      {/* Center Bethlehem gold star */}
      <StarSparkle cx={20} cy={19.5} r={7.8} color={palette.gold} opacity={0.96} />
      <StarSparkle cx={20} cy={19.5} r={4} color={palette.cream} opacity={0.95} />
    </Svg>
  );
}

/**
 * Interactive Warm-Glass Noel Hearth Plaque for the Home greeting row.
 * Fits beside `MoreButton` at `minHeight: 68dp` without shifting `HEADER_BAND_H`
 * or `GRID_CELL_H`, and opens Holiday Music in 1 tap.
 */
export function HolidayHeroCard({
  copy,
  onPress,
  testID = "holiday-hero-card",
}: {
  copy: HolidayOccasionCopy;
  onPress: () => void;
  testID?: string;
}) {
  const { colors, theme } = useTheme();
  const palette = resolveHolidayPalette(colors, theme);
  const rimColor =
    theme === "light"
      ? mix(palette.gold, palette.holly, 52)
      : mix(palette.goldWarm, palette.holly, 48);

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${copy.title}. ${copy.subtitle}`}
      onPress={() => {
        hapticTap();
        onPress();
      }}
      style={({ pressed }) => ({
        marginBottom: 8,
        maxWidth: 336,
        flexShrink: 1,
        opacity: pressed ? 0.9 : 1,
        transform: [{ scale: pressed ? 0.985 : 1 }],
      })}
    >
      <Material
        tier="thin"
        tone={palette.holly}
        style={{
          minHeight: MIN_TARGET_DP + 4,
          borderRadius: RADII.lg + 2,
          borderWidth: 1,
          borderColor: mix(rimColor, "transparent", theme === "light" ? 46 : 42),
          backgroundColor: mix(
            palette.gold,
            colors["color-surface-1"],
            theme === "light" ? 12 : 14,
          ),
          paddingHorizontal: 14,
          paddingVertical: 9,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        }}
      >
        <View
          style={{
            width: 46,
            height: 46,
            borderRadius: 15,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: mix(
              palette.spruce,
              colors["color-surface-2"],
              theme === "light" ? 18 : 28,
            ),
            borderWidth: 1,
            borderColor: mix(palette.gold, SPECULAR_AT(0.75), 55),
          }}
        >
          <NoelWreathMedallion palette={palette} />
        </View>

        <View style={{ flexShrink: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              numberOfLines={1}
              style={{
                color: colors["color-text-primary"],
                fontFamily: FONTS.display,
                fontSize: 26,
                lineHeight: 30,
                fontWeight: "400",
                letterSpacing: -0.5,
              }}
            >
              {copy.title}
            </Text>
            {copy.badge ? (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: RADII.pill,
                  backgroundColor: mix(palette.holly, "transparent", theme === "light" ? 16 : 24),
                  borderWidth: 1,
                  borderColor: mix(palette.holly, "transparent", 42),
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: palette.hollyInk,
                    fontSize: TYPOGRAPHY.label.fontSize,
                    lineHeight: 18,
                    fontWeight: "800",
                    letterSpacing: 0.8,
                  }}
                >
                  {copy.badge}
                </Text>
              </View>
            ) : null}
          </View>

          <Text
            numberOfLines={1}
            style={{
              color: palette.hollyInk,
              fontSize: TYPOGRAPHY.label.fontSize,
              lineHeight: TYPOGRAPHY.label.lineHeight,
              fontWeight: "700",
              marginTop: 1,
            }}
          >
            {copy.subtitle}
          </Text>
        </View>
      </Material>
    </Pressable>
  );
}

/**
 * Subtle frosted snow-glint rim & bottom-right crystal accent for non-full-bleed
 * bento cards when the Holiday dashboard theme is active.
 *
 * Clears both the top-left 72dp `WidgetIconOrb` (`left >= 76`) and top-right
 * `headerRight` actions (`See all →`, `Open →`, `5:06 PM`), while leaving card
 * interiors untouched so per-widget chroma spread and disc readability hold.
 */
export function HolidayCardFrostTrim() {
  const { colors, theme } = useTheme();
  const palette = resolveHolidayPalette(colors, theme);

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
      }}
    >
      {/* Frosted champagne-ice top specular snow crest */}
      <LinearGradient
        colors={[
          mix(palette.snow, "transparent", 0),
          mix(palette.snow, palette.goldWarm, 68),
          mix(palette.ice, "transparent", 0),
        ]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={{
          position: "absolute",
          top: 0,
          left: 76,
          right: 28,
          height: 2,
          opacity: theme === "light" ? 0.85 : 0.5,
        }}
      />
      <View style={{ position: "absolute", bottom: 8, right: 11 }}>
        <Svg width={22} height={22} viewBox="0 0 22 22">
          <CrystalSnowflake
            cx={13}
            cy={13}
            r={5.8}
            color={theme === "light" ? palette.ice : palette.snow}
            opacity={theme === "light" ? 0.44 : 0.3}
          />
          <StarSparkle cx={5} cy={6} r={2.8} color={palette.gold} opacity={0.5} />
        </Svg>
      </View>
    </View>
  );
}

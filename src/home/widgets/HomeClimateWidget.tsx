import React from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTheme } from "../../theme/ThemeProvider";
import { useAuth } from "../../state/AuthProvider";
import { hapticTap } from "../../theme/haptics";
import { mix } from "../../theme/mix";
import { RADII, TYPOGRAPHY } from "../../theme/tokens";
import { EmptyState } from "../../ui/EmptyState";
import { useHAState, entitiesByDomain, formatAreaName } from "./ha-state";
import { WidgetFrame } from "./WidgetFrame";
import type { WallWidgetProps } from "../widgets";

function ClimateEmpty({ signedOut, onPress }: { signedOut: boolean; onPress: () => void }) {
  const { colors, accentColor } = useTheme();
  const cyan = colors["color-accent-cyan"] ?? accentColor;
  return (
    <Pressable
      testID="homeClimate-empty-open"
      accessibilityRole="button"
      accessibilityLabel={
        signedOut
          ? "Sign in to view climate — open House controls"
          : "No climate data — open House controls"
      }
      onPress={() => {
        hapticTap();
        onPress();
      }}
      style={({ pressed }) => ({
        flex: 1,
        width: "100%",
        justifyContent: "space-between",
        paddingBottom: 4,
        opacity: pressed ? 0.78 : 1,
      })}
    >
      <EmptyState
        flat
        icon={signedOut ? "🔐" : "🌡️"}
        title={signedOut ? "Sign in for climate" : "No climate data"}
        body={signedOut ? "Tap your profile above to view indoor temps." : undefined}
        style={{ justifyContent: "flex-start", paddingTop: signedOut ? 2 : 0 }}
      />
      <View
        style={{
          alignSelf: "center",
          borderRadius: 999,
          paddingHorizontal: 14,
          paddingVertical: 5,
          backgroundColor: mix(cyan, "transparent", 14),
          borderWidth: 1,
          borderColor: mix(cyan, "transparent", 32),
        }}
      >
        <Text
          style={{
            color: colors["color-text-primary"],
            fontSize: TYPOGRAPHY.label.fontSize,
            fontWeight: "600",
          }}
        >
          Open House →
        </Text>
      </View>
    </Pressable>
  );
}

/** Wall climate tile in Warm Glass v3. */
export function HomeClimateWidget({ shape }: Partial<WallWidgetProps> = {}) {
  const { colors, accentColor } = useTheme();
  const { role, hydrated } = useAuth();
  const router = useRouter();
  const { states, loaded, error, refresh } = useHAState();
  const signedOut = hydrated && role === null;
  const cyan = colors["color-accent-cyan"] ?? accentColor;
  const isWide = shape === "2x1";

  const prevRoleRef = React.useRef(role);
  React.useEffect(() => {
    if (prevRoleRef.current === null && role !== null) {
      refresh();
    }
    prevRoleRef.current = role;
  }, [role, refresh]);

  const climates = entitiesByDomain(states, "climate").slice(0, isWide ? 4 : 2);
  const subtitle =
    climates.length > 0
      ? "Indoor temperature & HVAC"
      : signedOut
        ? "Sign in to view thermostats"
        : "Thermostat & humidity";

  return (
    <WidgetFrame
      id="homeClimate"
      icon="🌡️"
      title="Home Climate"
      description={subtitle}
      onHeaderPress={() => router.push("/ha" as never)}
      headerPressLabel="Open Home controls"
      status={loaded ? (error && states.length === 0 ? "error" : "ready") : "loading"}
      failure={error && states.length === 0 ? "error" : null}
      hasData={states.length > 0}
      stale={!!error && states.length > 0}
      onRetry={refresh}
    >
      {states.length === 0 && loaded ? (
        <ClimateEmpty signedOut={signedOut} onPress={() => router.push("/ha" as never)} />
      ) : climates.length === 0 ? (
        <ClimateEmpty signedOut={false} onPress={() => router.push("/ha" as never)} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open climate controls"
          onPress={() => {
            hapticTap();
            router.push("/ha" as never);
          }}
          style={({ pressed }) => ({
            flex: 1,
            gap: 8,
            flexDirection: isWide ? "row" : "column",
            flexWrap: isWide ? "wrap" : "nowrap",
            justifyContent: isWide ? "space-between" : "center",
            opacity: pressed ? 0.82 : 1,
          })}
        >
          {climates.map((c) => {
            const attrs = c.attributes ?? {};
            const current = attrs.current_temperature;
            const target = attrs.temperature;
            const humidity = attrs.current_humidity;
            const mode = typeof attrs.hvac_mode === "string" ? attrs.hvac_mode : c.state;
            const friendly =
              typeof attrs.friendly_name === "string" && attrs.friendly_name.trim()
                ? attrs.friendly_name.trim()
                : formatAreaName(c.entity_id.split(".")[1] ?? "Thermostat");
            return (
              <View
                key={c.entity_id}
                style={{
                  width: isWide ? "48.5%" : "100%",
                  borderRadius: RADII.lg,
                  borderWidth: 1,
                  borderColor: mix(cyan, "transparent", 34),
                  backgroundColor: mix(cyan, colors["color-surface-2"] ?? "transparent", 16),
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  gap: 4,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: colors["color-text-secondary"],
                      fontSize: TYPOGRAPHY.label.fontSize,
                      fontWeight: "600",
                    }}
                  >
                    {friendly}
                  </Text>
                  <View
                    style={{
                      borderRadius: 999,
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                      backgroundColor: mix(cyan, "transparent", 20),
                      borderWidth: 1,
                      borderColor: mix(cyan, "transparent", 38),
                    }}
                  >
                    <Text style={{ color: colors["color-text-primary"], fontSize: TYPOGRAPHY.label.fontSize, fontWeight: "700" }}>
                      {String(mode)}
                    </Text>
                  </View>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <Text
                    style={{
                      color: colors["color-text-primary"],
                      fontSize: TYPOGRAPHY.title.fontSize,
                      fontWeight: "700",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    🌡️ {typeof current === "number" ? `${Math.round(current)}°` : "—"} →{" "}
                    {typeof target === "number" ? `${Math.round(target)}°` : "—"}
                  </Text>
                  {typeof humidity === "number" ? (
                    <Text style={{ color: colors["color-text-secondary"], fontSize: TYPOGRAPHY.label.fontSize, fontWeight: "600" }}>
                      Humidity {Math.round(humidity)}%
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </Pressable>
      )}
    </WidgetFrame>
  );
}

export default HomeClimateWidget;

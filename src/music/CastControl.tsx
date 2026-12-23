import React from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useTheme } from "../theme/ThemeProvider";
import { hapticTap } from "../theme/haptics";
import { mix } from "../theme/mix";
import { musicTokensFor } from "../theme/music-tokens";
import { TYPOGRAPHY } from "../theme/tokens";
import { Modal } from "../ui/Modal";
import { CastVolume } from "./CastVolume";
import { useCast } from "./CastProvider";
import { MusicIcon } from "./MusicIcons";
import type { MediaTrack } from "./types";

let NativeCastButton: React.ComponentType<{
  style?: object;
  tintColor?: string;
  pointerEvents?: "none" | "auto" | "box-none" | "box-only";
}> | null = null;
if (Platform.OS !== "web") {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native host button required for showCastDialog on Android
    const mod = require("react-native-google-cast") as {
      CastButton?: React.ComponentType<{
        style?: object;
        tintColor?: string;
        pointerEvents?: "none" | "auto" | "box-none" | "box-only";
      }>;
    };
    if (typeof mod?.CastButton === "function" || (mod?.CastButton && typeof mod.CastButton === "object")) {
      NativeCastButton = mod.CastButton;
    }
  } catch {
    NativeCastButton = null;
  }
}

export interface CastControlProps {
  track: MediaTrack | null;
}

export function CastControl({ track }: CastControlProps) {
  const { colors, theme, boost } = useTheme();
  const tokens = React.useMemo(() => musicTokensFor(theme, boost), [theme, boost]);
  const cast = useCast();
  const [open, setOpen] = React.useState(false);
  const [working, setWorking] = React.useState(false);

  const busy = cast.busy || working;
  const unavailable = cast.state === "unavailable";
  const searching = cast.state === "connecting" || busy;
  const castingLabel =
    cast.casting && cast.target
      ? `Casting · ${cast.target.name}`
      : cast.casting
        ? "Casting"
        : cast.target
          ? `Connected · ${cast.target.name}`
          : "Cast";

  const pick = async (id: string) => {
    if (busy) return;
    setWorking(true);
    try {
      if (cast.target?.id === id && track && !cast.casting) {
        await cast.startCast(track);
        return;
      }
      const connected = await cast.connect(id);
      if (connected && track) await cast.startCast(track);
    } catch {
      // The provider surfaces its own failure copy; never let a rejecting
      // provider method escape through `void`.
    } finally {
      setWorking(false);
    }
  };

  const openGroupDialog = async () => {
    if (busy || !cast.openNativeDialog) return;
    setOpen(false);
    try {
      await cast.openNativeDialog();
    } catch {
      // Best-effort handoff to Android's native Cast dialog.
    }
  };

  const stop = async () => {
    if (busy) return;
    setWorking(true);
    try {
      await cast.disconnect();
    } catch {
      // The provider surfaces its own failure copy; never let a rejecting
      // provider method escape through `void`.
    } finally {
      setWorking(false);
    }
  };

  const activeCast = cast.casting;

  return (
    <>
      {NativeCastButton ? (
        <View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          style={{ width: 1, height: 1, opacity: 0, position: "absolute" }}
        >
          <NativeCastButton style={{ width: 1, height: 1 }} />
        </View>
      ) : null}
      <Pressable
        testID="cast-open"
        accessibilityRole="button"
        accessibilityLabel={
          cast.casting && cast.target
            ? `Casting to ${cast.target.name}. Change cast device`
            : cast.target
              ? `Connected to ${cast.target.name}. Change cast device`
              : "Cast to a device"
        }
        onPress={() => {
          hapticTap();
          void cast.refreshDevices?.();
          setOpen(true);
        }}
        style={{
          minHeight: 64,
          minWidth: 64,
          maxWidth: 320,
          paddingHorizontal: 18,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          borderRadius: 999,
          backgroundColor: activeCast ? tokens.accent : tokens.scrim,
          borderWidth: 1,
          borderColor: activeCast ? tokens.accent : tokens.panelRim,
        }}
      >
        <MusicIcon
          name={activeCast ? "speaker" : "cast"}
          size={20}
          color={activeCast ? tokens.onAccent : tokens.label}
          filled={activeCast}
        />
        <Text
          numberOfLines={1}
          style={{
            color: activeCast ? tokens.onAccent : tokens.label,
            fontSize: 16,
            fontWeight: "700",
          }}
        >
          {castingLabel}
        </Text>
      </Pressable>

      <Modal
        visible={open}
        onClose={() => setOpen(false)}
        title="Cast"
        testID="cast-modal"
        style={{
          maxWidth: 780,
          width: "94%",
          maxHeight: "90%",
          padding: 28,
          borderRadius: 32,
        }}
      >
        <View style={{ gap: 16, paddingBottom: 36 }}>
          {cast.error ? (
            <Text
              testID="cast-error"
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={{
                color: colors["color-accent-rose"],
                fontSize: 18,
                lineHeight: 26,
              }}
            >
              {cast.error}
            </Text>
          ) : null}

          {unavailable ? (
            <Text
              testID="cast-unavailable"
              style={{
                color: tokens.label2,
                fontSize: 18,
                lineHeight: 26,
              }}
            >
              {"Casting isn't available on this device."}
            </Text>
          ) : searching && cast.devices.length === 0 ? (
            <Text
              testID="cast-searching"
              style={{
                color: tokens.label2,
                fontSize: 18,
                lineHeight: 26,
              }}
            >
              Searching for cast devices…
            </Text>
          ) : cast.devices.length === 0 ? (
            <Text
              testID="cast-empty"
              style={{
                color: tokens.label2,
                fontSize: 18,
                lineHeight: 26,
              }}
            >
              No cast devices found.
            </Text>
          ) : (
            cast.devices.map((device) => {
              const connected = cast.target?.id === device.id;
              const isGroup = device.isGroup === true;
              return (
                <Pressable
                  key={device.id}
                  testID={`cast-device-${device.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isGroup
                      ? `Cast to speaker group ${device.name}`
                      : `Cast to ${device.name}`
                  }
                  accessibilityState={{ disabled: busy, selected: connected }}
                  disabled={busy}
                  onPress={() => {
                    hapticTap();
                    void pick(device.id);
                  }}
                  style={{
                    minHeight: 76,
                    paddingHorizontal: 22,
                    paddingVertical: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                    borderRadius: 18,
                    borderWidth: 1,
                    borderColor: connected ? tokens.accent : tokens.panelRim,
                    backgroundColor: tokens.sheet,
                  }}
                >
                  <MusicIcon
                    name={connected || isGroup ? "speaker" : "cast"}
                    size={22}
                    color={connected || isGroup ? tokens.accent : tokens.label}
                    filled={connected || isGroup}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text
                        numberOfLines={1}
                        style={{ flexShrink: 1, color: tokens.label, fontSize: 20, fontWeight: "600" }}
                      >
                        {device.name}
                      </Text>
                      {isGroup ? (
                        <View
                          testID={`cast-group-badge-${device.id}`}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 2,
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: tokens.accent,
                            backgroundColor: mix(tokens.accent, tokens.sheet, 18),
                          }}
                        >
                          <Text style={{ color: tokens.label, fontSize: TYPOGRAPHY.label.fontSize, fontWeight: "700" }}>
                            Group
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    {isGroup ? (
                      <Text
                        numberOfLines={1}
                        style={{ color: tokens.label3, fontSize: TYPOGRAPHY.label.fontSize }}
                      >
                        Plays on all grouped speakers together
                      </Text>
                    ) : null}
                  </View>
                  {connected ? (
                    <View
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: tokens.accent,
                      }}
                    >
                      <Text style={{ color: tokens.onAccent, fontSize: 16, fontWeight: "700" }}>
                        Connected
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })
          )}

          {!unavailable && cast.devices.length > 1 ? (
            <Text
              style={{
                color: tokens.label3,
                fontSize: TYPOGRAPHY.label.fontSize,
                lineHeight: TYPOGRAPHY.label.lineHeight,
              }}
            >
              Tip: Pick a Speaker Group to play everywhere in sync, or tap Group Speakers to combine speakers.
            </Text>
          ) : null}

          {!unavailable && cast.openNativeDialog ? (
            <Pressable
              testID="cast-native-dialog"
              accessibilityRole="button"
              accessibilityLabel="Group speakers using Android Cast"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => {
                hapticTap();
                void openGroupDialog();
              }}
              style={{
                minHeight: 64,
                paddingHorizontal: 20,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: tokens.accent,
                backgroundColor: mix(tokens.accent, tokens.sheet, 16),
              }}
            >
              <MusicIcon name="speaker" size={20} color={tokens.accent} />
              <Text style={{ color: tokens.label, fontSize: 18, fontWeight: "700" }}>
                Group Speakers
              </Text>
            </Pressable>
          ) : null}

          {cast.target !== null ? <CastVolume /> : null}

          {cast.target !== null ? (
            <Pressable
              testID="cast-stop"
              accessibilityRole="button"
              accessibilityLabel="Stop casting"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => {
                hapticTap();
                void stop();
              }}
              style={{
                minHeight: 76,
                paddingHorizontal: 24,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 18,
                borderWidth: 1,
                borderColor: tokens.panelRim,
                backgroundColor: tokens.scrim,
              }}
            >
              <Text style={{ color: tokens.label, fontSize: 20, fontWeight: "700" }}>
                Stop casting
              </Text>
            </Pressable>
          ) : null}
        </View>
      </Modal>
    </>
  );
}

export default CastControl;

import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Camera } from "expo-camera";
import * as MediaLibrary from "expo-media-library/legacy";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { Check, Folder, Plus, RefreshCw, Shield, Trash2 } from "lucide-react-native";
import {
  deviceStatus,
  hasNativeDevice,
  notchConfigure,
  notchCustomize,
  notchPlace,
  notchSettings,
  openDeviceSettings,
  syncNotch,
  type DeviceSetting,
  type DeviceStatus,
  type NotchConfig,
} from "../lib/device";
import { githubUser } from "../lib/github";
import { discoverComputers } from "../lib/sync";
import { isConfigured, testProvider } from "../lib/providers";
import { useStore } from "../lib/store";
import type { AccentId, ChatSize, VoiceSettings } from "../lib/types";
import { errorText, relativeTime, uid } from "../lib/util";
import { speakReply, stopSpeaking } from "../lib/voice";
import { ACCENTS, accentColor, CHAT_SIZES, colors, monoFont, radius } from "../theme";
import { BUILT_IN_MASCOTS } from "../lib/mascot";
import { Mascot } from "./Mascot";

/* -------------------------------------------------------------- helpers */

function Card({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

function Label({ children }: { children: React.ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}

function Help({ children }: { children: React.ReactNode }) {
  return <Text style={styles.help}>{children}</Text>;
}

function Pill({
  label,
  active,
  onPress,
  color,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  color?: string;
}) {
  return (
    <Pressable
      style={[styles.pill, active && { backgroundColor: color ?? colors.accent, borderColor: color ?? colors.accent }]}
      onPress={onPress}
    >
      <Text style={[styles.pillText, active && styles.pillTextActive]}>{label}</Text>
    </Pressable>
  );
}

function ToggleRow({
  title,
  hint,
  value,
  onChange,
}: {
  title: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.toggleTitle}>{title}</Text>
        {hint ? <Text style={styles.toggleHint}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.raised2, true: "#4f6b91" }}
        thumbColor={value ? colors.brand : colors.text3}
      />
    </View>
  );
}

/** Native device permissions: reads again when the user comes back from Android settings. */
function useDeviceStatus() {
  const [status, setStatus] = useState<DeviceStatus>({
    native: hasNativeDevice(),
    accessibility: false,
    allFiles: false,
    sdk: 0,
    volume: 0,
    overlay: false,
    notch: false,
  });
  const refresh = useCallback(() => {
    void deviceStatus().then(setStatus);
  }, []);
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh();
    });
    return () => sub.remove();
  }, [refresh]);
  return { status, native: hasNativeDevice(), refresh };
}

/* ---------------------------------------------------------------- notch */

const NOTCH_LOOKS = [
  { id: 0, label: "Black" },
  { id: 1, label: "Graphite" },
  { id: 2, label: "Frosted" },
  { id: 3, label: "Outlined" },
  { id: 4, label: "Lantas" },
];
const NOTCH_SIZES = [
  { id: 0, label: "Compact" },
  { id: 1, label: "Standard" },
  { id: 2, label: "Large" },
];
const NOTCH_WIDGETS: { key: keyof NotchConfig["widgets"]; flat: string; label: string }[] = [
  { key: "music", flat: "w_music", label: "Music" },
  { key: "notifications", flat: "w_notifications", label: "Notifications" },
  { key: "timer", flat: "w_timer", label: "Phone timer" },
  { key: "clock", flat: "w_clock", label: "Clock" },
  { key: "battery", flat: "w_battery", label: "Battery" },
  { key: "alarm", flat: "w_alarm", label: "Next alarm" },
];

function NotchCard({ status, refresh }: { status: DeviceStatus; refresh: () => void }) {
  const { state, updateSettings } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  const [cfg, setCfg] = useState<NotchConfig | null>(null);

  const load = useCallback(() => {
    void notchSettings().then((next) => {
      if (next) setCfg(next);
    });
  }, []);
  useEffect(() => {
    load();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        refresh();
        load();
      }
    });
    return () => sub.remove();
  }, [load, refresh]);

  const apply = useCallback((patch: Record<string, unknown>) => {
    void notchConfigure(patch).then((next) => {
      if (next) setCfg(next);
    });
  }, []);

  const canShow = status.accessibility || Boolean(status.overlay);
  const on = Boolean(status.notch);
  const statusColor = !canShow ? colors.warn : on ? colors.ok : colors.text3;
  const statusText = !canShow
    ? "Almost ready. Turn on Lantas accessibility so the notch can sit on the camera."
    : !status.accessibility
      ? "Accessibility is off, so the notch sits below the status bar. Turn on Lantas accessibility to put it on the camera."
      : on
        ? cfg?.hidden
          ? "Notch is on over the camera, hidden until you tap the camera. Tap it for the Lantas AI bar."
          : "Notch is on over the camera. Tap the notch to open the Lantas AI bar."
        : settings.notchOverlay
          ? "Notch is starting. Tap the camera in a moment. If it does not show, turn the notch off and on."
          : "Notch is off.";

  return (
    <Card>
      <Text style={[styles.blockTitle, { marginTop: 0 }]}>Notch</Text>
      <ToggleRow
        title="Lantas notch"
        hint="A macOS-style black notch on the camera. Tap it for the one-line Lantas AI bar; swipe up for Clipboard & Shelf, then widgets. Music shows only while music plays, and the timer follows your phone's Clock app."
        value={settings.notchOverlay}
        onChange={(value) => {
          updateSettings({ notchOverlay: value });
          void syncNotch(value).then(() => setTimeout(refresh, 700));
        }}
      />
      <Text style={[styles.statusLine, { color: statusColor }]}>{statusText}</Text>
      {!status.accessibility ? (
        <Pressable style={[styles.primaryBtn, { backgroundColor: accent }]} onPress={() => void openDeviceSettings("accessibility")}>
          <Text style={styles.primaryText}>Turn on Lantas accessibility</Text>
        </Pressable>
      ) : null}
      {on && canShow && !status.accessibility ? null : (
        <Pressable style={styles.ghostBtn} onPress={() => void openDeviceSettings("overlay")}>
          <Text style={styles.ghostText}>Display over other apps settings</Text>
        </Pressable>
      )}
      {settings.notchOverlay && canShow && !on ? (
        <Pressable
          style={styles.ghostBtn}
          onPress={() => {
            void syncNotch(false)
              .then(() => syncNotch(true))
              .then(() => setTimeout(refresh, 800));
          }}
        >
          <Text style={styles.ghostText}>Restart notch</Text>
        </Pressable>
      ) : null}

      {cfg ? (
        <>
          <Label>Look</Label>
          <View style={styles.pillRow}>
            {NOTCH_LOOKS.map((item) => (
              <Pill key={item.id} label={item.label} active={cfg.style === item.id} onPress={() => apply({ style: item.id })} />
            ))}
          </View>
          <Label>Size</Label>
          <View style={styles.pillRow}>
            {NOTCH_SIZES.map((item) => (
              <Pill key={item.id} label={item.label} active={cfg.size === item.id} onPress={() => apply({ size: item.id })} />
            ))}
          </View>
          <ToggleRow
            title="Hidden until tapped"
            hint="Nothing shows at rest. Tap the camera itself (or where you moved the notch) to open the AI bar. Turn off to see the notch shape all the time."
            value={cfg.hidden}
            onChange={(value) => apply({ hidden: value })}
          />
          <Label>Position</Label>
          {on ? (
            <View style={styles.buttonRow}>
              <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => void notchPlace()}>
                <Text style={styles.ghostText}>Place notch…</Text>
              </Pressable>
              <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => apply({ offX: 0, offY: 0 })}>
                <Text style={styles.ghostText}>Reset position</Text>
              </Pressable>
              <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => void notchCustomize()}>
                <Text style={styles.ghostText}>Customize on notch</Text>
              </Pressable>
            </View>
          ) : (
            <Help>Turn the notch on to move it or open Customize on the notch.</Help>
          )}
          <Label>Widgets</Label>
          <View style={styles.pillRow}>
            {NOTCH_WIDGETS.map((item) => (
              <Pill
                key={item.key}
                label={item.label}
                active={cfg.widgets[item.key]}
                onPress={() => apply({ [item.flat]: !cfg.widgets[item.key] })}
              />
            ))}
          </View>
        </>
      ) : null}
      <Help>
        Tap the notch (or the camera when hidden) for the Lantas AI bar, like Lantas on the Mac. Swipe up for
        Clipboard & Shelf: clipboard text fills the prompt, shelf files open with a tap, drag a file up to the notch to
        save it, and drag a shelf file out to share it. Swipe up again for widgets. Long-press the closed notch, or tap
        Customize in the widgets page, to change the look and placement right on the notch. Notifications, music and
        the phone Clock timer need notification access; they update only while they are on your phone.
      </Help>
    </Card>
  );
}

/* ----------------------------------------------------------- appearance */

export function AppearancePanel() {
  const { state, updateSettings } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  return (
    <>
      <Card>
        <Label>Accent color</Label>
        <View style={styles.swatchRow}>
          {ACCENTS.map((item) => (
            <Pressable
              key={item.id}
              style={[styles.swatch, { backgroundColor: item.color }, settings.accent === item.id && styles.swatchOn]}
              onPress={() => updateSettings({ accent: item.id as AccentId })}
              accessibilityLabel={item.label}
            >
              {settings.accent === item.id ? <Check size={14} color={colors.accentInk} /> : null}
            </Pressable>
          ))}
        </View>
        <Help>Buttons, the send arrow and the mascot accent use this color. It stays in step with Lantas on the computer.</Help>

        <Label>Chat text size</Label>
        <View style={styles.pillRow}>
          {(["small", "default", "large"] as ChatSize[]).map((size) => (
            <Pill
              key={size}
              label={CHAT_SIZES[size].label}
              active={settings.chatSize === size}
              onPress={() => updateSettings({ chatSize: size })}
              color={accent}
            />
          ))}
        </View>
      </Card>
      <Card>
        <ToggleRow
          title="Reduce motion"
          hint="Stops the mascot animation and other moving parts."
          value={settings.reduceMotion}
          onChange={(value) => updateSettings({ reduceMotion: value })}
        />
        <Help>The app uses the dark look for now. Accent color, text size and the mascot follow this phone and the desktop app.</Help>
      </Card>
    </>
  );
}

/* --------------------------------------------------------------- mascot */

const PALETTES: Array<{ id: string; name: string; body: string; ink: string; shadow: string }> = [
  { id: "snow", name: "Snow", body: "#e9eaec", ink: "#66686c", shadow: "#5a5c60" },
  { id: "mint", name: "Mint", body: "#a8e6c9", ink: "#2c5e4a", shadow: "#4b8d72" },
  { id: "peach", name: "Peach", body: "#ffc9a8", ink: "#7a3f22", shadow: "#c98a68" },
  { id: "sky", name: "Sky", body: "#a9cdf7", ink: "#254a7a", shadow: "#6b95c9" },
  { id: "grape", name: "Grape", body: "#cdb6f5", ink: "#47307a", shadow: "#8a70c4" },
  { id: "charcoal", name: "Charcoal", body: "#4b4d52", ink: "#17171a", shadow: "#2a2b2f" },
];

export function MascotPanel() {
  const { state, updateSettings } = useStore();
  const settings = state.settings;
  const avatar = settings.avatar || "cloud";
  const list = [
    ...BUILT_IN_MASCOTS,
    ...(settings.customAvatars ?? []).map((item) => ({ id: item.id, name: item.name, blurb: "Custom mascot" })),
  ];
  const current = settings.avatarColors?.[avatar];
  const accent = accentColor(settings.accent);
  return (
    <>
      <Card>
        <View style={{ alignItems: "center", paddingVertical: 8 }}>
          <Mascot size={120} />
          <Text style={styles.mascotName}>{list.find((item) => item.id === avatar)?.name ?? "Cloud"}</Text>
          <Text style={styles.mascotBlurb}>{list.find((item) => item.id === avatar)?.blurb ?? "The stepped cumulus"}</Text>
        </View>
        <Help>
          The same mascots as the desktop app: the cloud, the face and the full mascot library. Pick one
          here or in Lantas on the computer; the choice syncs.
        </Help>
      </Card>
      <Card>
        <Label>Mascot</Label>
        <View style={styles.mascotGrid}>
          {list.map((item) => {
            const selected = avatar === item.id;
            return (
              <Pressable
                key={item.id}
                style={[styles.mascotCell, selected && { borderColor: accent, backgroundColor: colors.sel }]}
                onPress={() => updateSettings({ avatar: item.id })}
              >
                <Mascot size={44} avatar={item.id} />
                <Text style={[styles.mascotCellText, selected && { color: colors.text }]} numberOfLines={1}>
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Card>
        <Label>Colors</Label>
        <View style={styles.pillRow}>
          {PALETTES.map((palette) => {
            const active =
              current?.body === palette.body && current?.ink === palette.ink && current?.shadow === palette.shadow;
            return (
              <Pressable
                key={palette.id}
                style={[styles.paletteChip, active && { borderColor: accent }]}
                onPress={() =>
                  updateSettings({ avatarColors: { ...settings.avatarColors, [avatar]: { body: palette.body, ink: palette.ink, shadow: palette.shadow } } })
                }
              >
                <View style={[styles.paletteDot, { backgroundColor: palette.body, borderColor: palette.ink }]} />
                <Text style={styles.paletteText}>{palette.name}</Text>
              </Pressable>
            );
          })}
        </View>
        {current ? (
          <Pressable
            style={styles.ghostBtn}
            onPress={() => {
              const next = { ...settings.avatarColors };
              delete next[avatar];
              updateSettings({ avatarColors: next });
            }}
          >
            <Text style={styles.ghostText}>Reset to the mascot's own colors</Text>
          </Pressable>
        ) : null}
      </Card>
    </>
  );
}

/* ---------------------------------------------------------------- voice */

export function VoicePanel() {
  const { state, updateSettings, notify } = useStore();
  const settings = state.settings;
  const voice = settings.voice;
  const accent = accentColor(settings.accent);
  const [testing, setTesting] = useState(false);
  const patch = (value: Partial<VoiceSettings>) => updateSettings({ voice: { ...voice, ...value } });
  const apiReady = Boolean(
    isConfigured(voice.apiProvider === "custom" ? "custom" : voice.apiProvider, settings.providers[voice.apiProvider]),
  );

  const test = async () => {
    setTesting(true);
    try {
      await speakReply("Hello, I am Lantas. This is how my voice sounds.", settings);
    } catch (error) {
      notify(errorText(error));
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <Card>
        <ToggleRow
          title="Read replies aloud"
          hint="Speaks the final answer after each chat reply. Tap stop in the chat or send a new message to end it."
          value={voice.speakReplies}
          onChange={(value) => patch({ speakReplies: value })}
        />
        <ToggleRow
          title="Send right after dictation"
          hint="When the microphone stops, send the words instead of putting them in the box."
          value={voice.autoSend}
          onChange={(value) => patch({ autoSend: value })}
        />
      </Card>
      <Card>
        <Label>Voice engine</Label>
        <View style={styles.pillRow}>
          <Pill label="Phone's own voice" active={voice.engine === "system"} onPress={() => patch({ engine: "system" })} color={accent} />
          <Pill label="Speech API" active={voice.engine === "api"} onPress={() => patch({ engine: "api" })} color={accent} />
        </View>
        <Help>
          The phone's voice is free and works offline. The speech API uses an OpenAI-compatible key for both
          speaking replies and turning your voice into text with the mic button.
        </Help>

        <Label>Speech API provider</Label>
        <View style={styles.pillRow}>
          {(["openai", "groq", "custom"] as const).map((item) => (
            <Pill
              key={item}
              label={item === "openai" ? "OpenAI" : item === "groq" ? "Groq" : "Custom"}
              active={voice.apiProvider === item}
              onPress={() => patch({ apiProvider: item })}
              color={accent}
            />
          ))}
        </View>
        <Text style={[styles.statusLine, { color: apiReady ? colors.ok : colors.text3 }]}>
          {apiReady
            ? `Using your ${voice.apiProvider === "custom" ? "custom server" : voice.apiProvider} key.`
            : "Add the provider's key in Settings → Providers (Custom needs a base URL) to use the mic and the API voice."}
        </Text>
        <Label>Speaking model</Label>
        <TextInput
          value={voice.ttsModel}
          onChangeText={(value) => patch({ ttsModel: value })}
          placeholder="gpt-4o-mini-tts"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          selectionColor={accent}
        />
        <Label>Speaking voice</Label>
        <TextInput
          value={voice.ttsVoice}
          onChangeText={(value) => patch({ ttsVoice: value })}
          placeholder="alloy"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          selectionColor={accent}
        />
        <Label>Dictation model</Label>
        <TextInput
          value={voice.sttModel}
          onChangeText={(value) => patch({ sttModel: value })}
          placeholder="whisper-1"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          selectionColor={accent}
        />
      </Card>
      <Card>
        <Label>Phone voice language</Label>
        <TextInput
          value={voice.language}
          onChangeText={(value) => patch({ language: value })}
          placeholder="en-US"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          selectionColor={accent}
        />
        <Label>Speed</Label>
        <View style={styles.pillRow}>
          {[0.8, 1, 1.2, 1.5].map((rate) => (
            <Pill key={rate} label={`${rate}×`} active={Math.abs(voice.rate - rate) < 0.01} onPress={() => patch({ rate })} color={accent} />
          ))}
        </View>
        <Label>Pitch</Label>
        <View style={styles.pillRow}>
          {[0.8, 1, 1.2].map((pitch) => (
            <Pill key={pitch} label={`${pitch}`} active={Math.abs(voice.pitch - pitch) < 0.01} onPress={() => patch({ pitch })} color={accent} />
          ))}
        </View>
        <View style={styles.buttonRow}>
          <Pressable style={[styles.primaryBtn, { backgroundColor: accent, marginTop: 0 }]} onPress={() => void test()} disabled={testing}>
            {testing ? <ActivityIndicator size="small" color={colors.accentInk} /> : null}
            <Text style={styles.primaryText}>{testing ? "Speaking…" : "Test voice"}</Text>
          </Pressable>
          <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => stopSpeaking()}>
            <Text style={styles.ghostText}>Stop</Text>
          </Pressable>
        </View>
        <Help>
          The mic button in the chat records your voice and turns it into text with the speech API. On the
          phone's keyboard, the microphone key also works for dictation at any time.
        </Help>
      </Card>
    </>
  );
}

/* ---------------------------------------------------------- permissions */

function PermissionState({ on }: { on: boolean }) {
  return (
    <View style={[styles.permBadge, on ? styles.permOn : styles.permOff]}>
      <Text style={[styles.permBadgeText, on && { color: colors.ok }]}>{on ? "On" : "Off"}</Text>
    </View>
  );
}

export function PermissionsPanel() {
  const { state, updateSettings, notify } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  const { status, native, refresh } = useDeviceStatus();

  const ask = async (kind: "mic" | "camera" | "photos") => {
    try {
      const result =
        kind === "mic"
          ? await requestRecordingPermissionsAsync()
          : kind === "camera"
            ? await Camera.requestCameraPermissionsAsync()
            : await MediaLibrary.requestPermissionsAsync();
      notify(result.granted ? `${kind === "mic" ? "Microphone" : kind === "camera" ? "Camera" : "Photos"} permission is on.` : "Permission was not given.");
    } catch (error) {
      notify(errorText(error));
    }
  };

  const openAndroid = (target: DeviceSetting) => {
    void openDeviceSettings(target).then(() => {
      setTimeout(refresh, 1200);
    });
  };

  return (
    <>
      <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>What Lantas may do</Text>
        <ToggleRow
          title="File access"
          hint="Lets the assistant list, read, write and search files in your projects, and in phone storage when All files access is on."
          value={settings.fileAccess}
          onChange={(value) => updateSettings({ fileAccess: value })}
        />
        <ToggleRow
          title="Mobile control"
          hint="Lets the assistant read the screen, tap, type, swipe and press volume or media keys. In the APK this runs on the phone; in Expo Go it needs the computer link."
          value={settings.screenAccess}
          onChange={(value) => updateSettings({ screenAccess: value })}
        />
        <ToggleRow
          title="Computer actions"
          hint="Lets the assistant use your computer's tools when the computer is reachable."
          value={settings.computerControl}
          onChange={(value) => updateSettings({ computerControl: value })}
        />
        <ToggleRow
          title="Ask before actions"
          hint="Lantas asks in the chat before it acts on the phone, files, GitHub, MCP or the computer."
          value={settings.permissionMode === "ask"}
          onChange={(value) => updateSettings({ permissionMode: value ? "ask" : "auto" })}
        />
      </Card>

      {native ? (
        <Card>
          <Text style={[styles.blockTitle, { marginTop: 0 }]}>On this phone</Text>
          <View style={styles.permRow}>
            <View style={styles.permIcon}>
              <Shield size={16} color={colors.text2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Accessibility service</Text>
              <Text style={styles.toggleHint}>
                {status.accessibility
                  ? "On. Lantas can read the screen and tap, type and swipe for you when you ask."
                  : "Off. Turn it on so Mobile control works on the phone without a computer."}
              </Text>
            </View>
            <PermissionState on={status.accessibility} />
          </View>
          <Pressable style={styles.ghostBtn} onPress={() => openAndroid("accessibility")}>
            <Text style={styles.ghostText}>{status.accessibility ? "Accessibility settings" : "Turn on accessibility"}</Text>
          </Pressable>
          <Text style={styles.step}>
            Android opens Accessibility → Downloaded apps (or Installed services). Tap Lantas, then switch it on.
          </Text>

          <View style={[styles.permRow, styles.permDivider]}>
            <View style={styles.permIcon}>
              <Folder size={16} color={colors.text2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>All files access</Text>
              <Text style={styles.toggleHint}>
                {status.allFiles
                  ? "On. The assistant can read and write /sdcard/Download, Documents, DCIM and more."
                  : "Off. Turn it on so the assistant can use real files in phone storage."}
              </Text>
            </View>
            <PermissionState on={status.allFiles} />
          </View>
          <Pressable style={styles.ghostBtn} onPress={() => openAndroid("files")}>
            <Text style={styles.ghostText}>{status.allFiles ? "All files access settings" : "Allow all files"}</Text>
          </Pressable>

          <View style={[styles.permRow, styles.permDivider]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Keep Lantas awake</Text>
              <Text style={styles.toggleHint}>
                Optional. Stops Android from closing Lantas in the middle of a long task.
              </Text>
            </View>
          </View>
          <Pressable style={styles.ghostBtn} onPress={() => openAndroid("battery")}>
            <Text style={styles.ghostText}>Battery settings</Text>
          </Pressable>
        </Card>
      ) : (
        <Card>
          <Text style={[styles.blockTitle, { marginTop: 0 }]}>On this phone</Text>
          <Help>
            Expo Go cannot add Android's accessibility service or All files access. Install the Lantas Android
            app (the Lantas APK) to turn on Mobile control, phone storage files and media volume on the phone
            itself.
          </Help>
        </Card>
      )}

      <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>Android permissions</Text>
        <View style={styles.pillRow}>
          <Pressable style={styles.ghostBtn} onPress={() => void ask("mic")}>
            <Text style={styles.ghostText}>Microphone</Text>
          </Pressable>
          <Pressable style={styles.ghostBtn} onPress={() => void ask("camera")}>
            <Text style={styles.ghostText}>Camera</Text>
          </Pressable>
          <Pressable style={styles.ghostBtn} onPress={() => void ask("photos")}>
            <Text style={styles.ghostText}>Photos & media</Text>
          </Pressable>
          <Pressable style={styles.ghostBtn} onPress={() => void Linking.openSettings()}>
            <Text style={styles.ghostText}>All app permissions</Text>
          </Pressable>
        </View>
        <Help>
          The microphone is used for the chat mic button, the camera for the flashlight and photos, and the
          media permission to save screenshots and list recent photos and videos. The last button opens
          Android's own permission list for Lantas.
        </Help>
      </Card>
      <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>Files on the phone</Text>
        <Help>
          Project files live in the app's own folder, so the assistant can use them with File access only.
          With All files access (APK), it can also list, read and write real files in phone storage: use paths
          like /sdcard/Download or /sdcard/Documents. Files you pick in the chat are copied into the message.
        </Help>
      </Card>
    </>
  );
}

/* --------------------------------------------------------------- skills */

export function SkillsPanel() {
  const { state, updateSettings, notify } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  return (
    <>
      <Card>
        {settings.skills.length === 0 ? (
          <Help>
            No skills are synced yet. Add or enable skills in Lantas on your computer, then pair and sync.
            Enabled skills are sent to the assistant with every chat.
          </Help>
        ) : (
          settings.skills.map((skill) => (
            <View key={skill.id} style={styles.skillRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.toggleTitle}>{skill.name}</Text>
                {skill.description ? (
                  <Text style={styles.toggleHint} numberOfLines={2}>
                    {skill.description}
                  </Text>
                ) : null}
              </View>
              <Switch
                value={skill.enabled !== false}
                onValueChange={(value) => {
                  updateSettings({
                    skills: settings.skills.map((item) => (item.id === skill.id ? { ...item, enabled: value } : item)),
                  });
                  notify(`${skill.name} ${value ? "turned on" : "turned off"}.`);
                }}
                trackColor={{ false: colors.raised2, true: "#4f6b91" }}
                thumbColor={skill.enabled !== false ? accent : colors.text3}
              />
            </View>
          ))
        )}
        <Help>
          Skills come from Lantas desktop. Each skill is a short set of instructions the assistant follows
          when a task matches it. Turn one off here to stop using it on the phone.
        </Help>
      </Card>
    </>
  );
}

/* --------------------------------------------------------- integrations */

export function IntegrationsPanel() {
  const { state, updateSettings, notify } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  const [token, setToken] = useState(settings.githubToken);
  const [busy, setBusy] = useState(false);
  const [composio, setComposio] = useState(settings.composioKey);

  const connectGithub = async () => {
    const clean = token.trim();
    if (!clean) {
      notify("Paste a GitHub token first.");
      return;
    }
    setBusy(true);
    try {
      const user = await githubUser(clean);
      updateSettings({ githubToken: clean, githubUser: user.login });
      notify(`GitHub connected as ${user.login}.`);
    } catch (error) {
      notify(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card>
        <Label>GitHub</Label>
        {settings.githubToken ? (
          <Text style={[styles.statusLine, { color: colors.ok }]}>
            Connected{settings.githubUser ? ` as ${settings.githubUser}` : ""}. Projects can link a repo and
            the assistant can read and write files there.
          </Text>
        ) : (
          <Help>Paste a GitHub token with repo access. Create one at github.com/settings/tokens.</Help>
        )}
        <TextInput
          value={token}
          onChangeText={setToken}
          placeholder="ghp_… or github_pat_…"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          selectionColor={accent}
        />
        <View style={styles.buttonRow}>
          <Pressable style={[styles.primaryBtn, { backgroundColor: accent, marginTop: 0 }]} onPress={() => void connectGithub()} disabled={busy}>
            {busy ? <ActivityIndicator size="small" color={colors.accentInk} /> : null}
            <Text style={styles.primaryText}>{busy ? "Connecting…" : settings.githubToken ? "Reconnect" : "Connect GitHub"}</Text>
          </Pressable>
          {settings.githubToken ? (
            <Pressable
              style={[styles.ghostBtn, { marginTop: 0 }]}
              onPress={() => {
                updateSettings({ githubToken: "", githubUser: "" });
                setToken("");
                notify("GitHub disconnected on this phone.");
              }}
            >
              <Text style={styles.ghostText}>Disconnect</Text>
            </Pressable>
          ) : null}
        </View>
      </Card>
      <Card>
        <Label>Composio</Label>
        <Help>
          Composio connects apps like Gmail, Slack, Notion and Drive. Lantas desktop runs those actions; its
          Composio connection follows your desktop settings. You can also keep your Composio key here so the
          phone and the computer share it.
        </Help>
        <TextInput
          value={composio}
          onChangeText={setComposio}
          placeholder="Composio API key"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          selectionColor={accent}
        />
        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.primaryBtn, { backgroundColor: accent, marginTop: 0 }]}
            onPress={() => {
              updateSettings({ composioKey: composio.trim() });
              notify(composio.trim() ? "Composio key saved." : "Composio key cleared.");
            }}
          >
            <Text style={styles.primaryText}>Save key</Text>
          </Pressable>
          <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => void Linking.openURL("https://dashboard.composio.dev")}>
            <Text style={styles.ghostText}>Open Composio</Text>
          </Pressable>
        </View>
        <Text style={[styles.statusLine, { color: settings.composioKey ? colors.ok : colors.text3 }]}>
          {settings.composioKey ? "Composio key saved on this phone." : "No Composio key on this phone yet."}
        </Text>
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ mcp */

export function McpPanel() {
  const { state, updateSettings, notify } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");

  const addServer = () => {
    const cleanName = name.trim();
    const cleanUrl = url.trim();
    if (!cleanName || !/^https?:\/\//i.test(cleanUrl)) {
      notify("Give the server a name and a full http(s) URL.");
      return;
    }
    const server = {
      id: uid("mcp"),
      name: cleanName,
      transport: "http" as const,
      url: cleanUrl,
      enabled: true,
      status: "untested" as const,
    };
    updateSettings({ mcpServers: [...settings.mcpServers, server] });
    setName("");
    setUrl("");
    notify(`${cleanName} added. Sync or use it through the computer link.`);
  };

  return (
    <>
      <Card>
        {settings.mcpServers.length === 0 ? (
          <Help>
            No MCP servers yet. Remote MCP servers added here run through the paired computer. Servers that
            run a local command on the computer stay on the desktop app.
          </Help>
        ) : (
          settings.mcpServers.map((server) => (
            <View key={server.id} style={styles.skillRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.toggleTitle}>{server.name}</Text>
                <Text style={styles.toggleHint} numberOfLines={1}>
                  {server.transport === "stdio" ? "Local command (desktop only)" : `${server.transport.toUpperCase()} · ${server.url ?? ""}`}
                </Text>
              </View>
              <Switch
                value={server.enabled !== false}
                onValueChange={(value) =>
                  updateSettings({
                    mcpServers: settings.mcpServers.map((item) => (item.id === server.id ? { ...item, enabled: value } : item)),
                  })
                }
                trackColor={{ false: colors.raised2, true: "#4f6b91" }}
                thumbColor={server.enabled !== false ? accent : colors.text3}
              />
              <Pressable
                hitSlop={8}
                onPress={() => {
                  updateSettings({ mcpServers: settings.mcpServers.filter((item) => item.id !== server.id) });
                  notify(`${server.name} removed.`);
                }}
              >
                <Trash2 size={16} color={colors.text3} />
              </Pressable>
            </View>
          ))
        )}
      </Card>
      <Card>
        <Label>Add a remote MCP server</Label>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Server name"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          selectionColor={accent}
        />
        <TextInput
          value={url}
          onChangeText={setUrl}
          placeholder="https://mcp.example.com/mcp"
          placeholderTextColor={colors.text3}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          selectionColor={accent}
        />
        <Pressable style={[styles.primaryBtn, { backgroundColor: accent }]} onPress={addServer}>
          <Plus size={15} color={colors.accentInk} />
          <Text style={styles.primaryText}>Add server</Text>
        </Pressable>
        <Help>
          The assistant calls MCP tools with the mcp tool: list servers, list a server's tools, then call one.
          Servers from Lantas desktop are copied here on sync.
        </Help>
      </Card>
    </>
  );
}

/* -------------------------------------------------------------- computer */

export function ComputerPanel() {
  const { state, pair, unpair, syncNow, updateSync, updateProvider, syncStatus, notify } = useStore();
  const sync = state.settings.sync;
  const computerConfig = state.settings.providers.computer;
  const paired = Boolean(sync.token);
  const [url, setUrl] = useState(sync.url);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<Array<{ url: string; name: string }>>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const accent = accentColor(state.settings.accent);

  const find = async () => {
    setFinding(true);
    setMessage(null);
    try {
      const list = await discoverComputers();
      setFound(list);
      if (list.length === 1) setUrl(list[0].url);
      if (list.length === 0) {
        setMessage({
          ok: false,
          text: "No computer found on this Wi-Fi. Check that both use the same Wi-Fi and that the phone server is on in Lantas on the computer.",
        });
      }
    } catch (error) {
      setMessage({ ok: false, text: errorText(error) });
    } finally {
      setFinding(false);
    }
  };

  const doPair = async () => {
    if (!url.trim() || !code.trim()) {
      setMessage({ ok: false, text: "Pick your computer and type the 6-digit code shown in Lantas on the computer." });
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await pair(url, code);
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
    if (result.ok) setCode("");
  };

  const doSync = async () => {
    setBusy(true);
    setMessage(null);
    const result = await syncNow(true);
    setMessage({ ok: result.ok, text: result.message ?? (result.ok ? "Synced." : "Sync failed.") });
    setBusy(false);
  };

  const refreshModels = async () => {
    setRefreshing(true);
    try {
      const answer = await testProvider("computer", computerConfig);
      if (answer.ok && answer.models.length) {
        updateProvider("computer", { models: answer.models });
        notify(`${answer.models.length} local models ready from your computer.`);
      } else {
        notify(answer.ok ? "The computer answered, but it has no local models running." : `No local models yet: ${answer.detail}`);
      }
    } catch (error) {
      notify(errorText(error));
    } finally {
      setRefreshing(false);
    }
  };

  if (paired) {
    const statusText =
      syncStatus === "connected"
        ? "Connected"
        : syncStatus === "connecting"
          ? "Syncing…"
          : sync.lastError
            ? "Offline — changes are saved on this phone"
            : "Waiting to reach the computer";
    const dotColor = syncStatus === "connected" ? colors.ok : syncStatus === "connecting" ? colors.warn : colors.text3;
    const localModels = computerConfig?.models ?? [];
    return (
      <>
        <Card>
          <View style={styles.computerHead}>
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.computerName}>{sync.computerName || "Computer"}</Text>
              <Text style={styles.computerUrl} numberOfLines={1}>
                {sync.url}
              </Text>
            </View>
          </View>
          <Text style={[styles.computerStatus, { color: syncStatus === "connected" ? colors.ok : colors.text2 }]}>{statusText}</Text>
          <Text style={styles.computerMeta}>
            {sync.lastSyncAt ? `Last sync: ${relativeTime(sync.lastSyncAt)} ago` : "Not synced yet"}
            {sync.lastError && syncStatus !== "connected" ? `\n${sync.lastError}` : ""}
          </Text>
          <ToggleRow
            title="Sync automatically"
            hint="Chats, projects, skills, MCP servers and settings sync whenever the computer is reachable."
            value={sync.autoSync}
            onChange={(value) => updateSync({ autoSync: value })}
          />
          <View style={styles.buttonRow}>
            <Pressable style={[styles.primaryBtn, { backgroundColor: accent, marginTop: 0 }]} onPress={() => void doSync()} disabled={busy}>
              {busy ? <ActivityIndicator size="small" color={colors.accentInk} /> : null}
              <Text style={styles.primaryText}>{busy ? "Syncing…" : "Sync now"}</Text>
            </Pressable>
            <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => unpair()}>
              <Text style={styles.ghostText}>Unpair</Text>
            </Pressable>
          </View>
          {message ? <Text style={[styles.message, { color: message.ok ? colors.ok : colors.err }]}>{message.text}</Text> : null}
        </Card>
        <Card>
          <Label>Local models on your computer</Label>
          <Text style={[styles.computerStatus, { color: localModels.length ? colors.ok : colors.text3, marginTop: 0 }]}>
            {localModels.length ? `${localModels.length} models ready` : "No local models loaded yet"}
          </Text>
          <Help>
            {localModels.length
              ? `Pick one under "This computer" in the model picker. ${localModels.slice(0, 4).join(", ")}`
              : "Open your local model server on the computer (Lantas Local, Ollama or LM Studio), then tap Refresh. The models then appear in the model picker under This computer."}
          </Help>
          <Pressable style={styles.ghostBtn} onPress={() => void refreshModels()} disabled={refreshing}>
            {refreshing ? <ActivityIndicator size="small" color={colors.text2} /> : <RefreshCw size={13} color={colors.text2} />}
            <Text style={styles.ghostText}>Refresh computer models</Text>
          </Pressable>
        </Card>
      </>
    );
  }

  return (
    <Card>
      <Text style={styles.computerIntro}>
        Use Lantas on your computer as a server. No terminal: on the computer open Lantas → Settings →
        Phone, start the phone server and read the 6-digit code. On this phone, find the computer and type
        the code. Chats, projects, skills, MCP servers and settings then sync both ways.
      </Text>
      <Pressable style={[styles.primaryBtn, { backgroundColor: accent }]} onPress={() => void find()} disabled={finding}>
        {finding ? <ActivityIndicator size="small" color={colors.accentInk} /> : <RefreshCw size={14} color={colors.accentInk} />}
        <Text style={styles.primaryText}>{finding ? "Looking on this Wi-Fi…" : "Find my computer"}</Text>
      </Pressable>
      {found.length > 0 ? (
        <View style={{ marginTop: 8 }}>
          {found.map((item) => (
            <Pressable
              key={item.url}
              style={[styles.foundRow, url === item.url && { borderColor: accent }]}
              onPress={() => setUrl(item.url)}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.foundName}>{item.name}</Text>
                <Text style={styles.foundUrl}>{item.url}</Text>
              </View>
              {url === item.url ? <Check size={15} color={accent} /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      <Label>Server address</Label>
      <TextInput
        value={url}
        onChangeText={(text) => {
          setUrl(text);
          setMessage(null);
        }}
        placeholder="http://192.168.1.20:47820"
        placeholderTextColor={colors.text3}
        style={styles.input}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        selectionColor={accent}
      />
      <Label>Pairing code</Label>
      <TextInput
        value={code}
        onChangeText={setCode}
        placeholder="6-digit code from the computer"
        placeholderTextColor={colors.text3}
        style={styles.input}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="number-pad"
        maxLength={10}
        selectionColor={accent}
      />
      <Pressable style={[styles.primaryBtn, { backgroundColor: accent }]} onPress={() => void doPair()} disabled={busy}>
        {busy ? <ActivityIndicator size="small" color={colors.accentInk} /> : null}
        <Text style={styles.primaryText}>{busy ? "Pairing…" : "Pair & sync"}</Text>
      </Pressable>
      {message ? <Text style={[styles.message, { color: message.ok ? colors.ok : colors.err }]}>{message.text}</Text> : null}
      <Help>
        Both devices need the same Wi-Fi. The phone keeps working offline and sends its changes on the next
        good sync. When paired, the computer's local models work on the phone.
      </Help>
    </Card>
  );
}

/* --------------------------------------------------------- mobile control */

export function MobileControlPanel() {
  const { state, updateSettings, syncStatus } = useStore();
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  const { status, native, refresh } = useDeviceStatus();
  const nativeReady = native && status.accessibility && settings.screenAccess;
  const adbReady = !nativeReady && syncStatus === "connected" && settings.screenAccess;
  const open = (url: string) => void Linking.openURL(url).catch(() => undefined);
  const openAndroid = (target: DeviceSetting) => {
    void openDeviceSettings(target).then(() => {
      setTimeout(refresh, 1200);
    });
  };
  return (
    <>
      <Card>
        <ToggleRow
          title="Mobile control"
          hint="The assistant reads this phone's screen and taps, types, swipes and presses keys."
          value={settings.screenAccess}
          onChange={(value) => updateSettings({ screenAccess: value })}
        />
        {native ? (
          <>
            <Text style={[styles.statusLine, { color: nativeReady ? colors.ok : colors.warn }]}>
              {nativeReady
                ? "Ready on this phone. Android's accessibility service reads the screen in the OpenPhoneUse way, one step at a time."
                : status.accessibility
                  ? "Accessibility is on. Turn Mobile control on above to use it."
                  : "Almost ready. Turn on Android's accessibility service for Lantas."}
            </Text>
            <Pressable style={[styles.primaryBtn, { backgroundColor: accent }]} onPress={() => openAndroid("accessibility")}>
              <Text style={styles.primaryText}>
                {status.accessibility ? "Accessibility settings" : "Turn on accessibility"}
              </Text>
            </Pressable>
          </>
        ) : (
          <Text style={[styles.statusLine, { color: adbReady ? colors.ok : colors.text3 }]}>
            {adbReady
              ? "Computer link ready. Expo Go cannot use Android's accessibility service, so Lantas controls this phone through ADB on the computer."
              : "Expo Go cannot use Android's accessibility service. Install the Lantas APK to control this phone without a computer, or pair with your computer and connect this phone with ADB."}
          </Text>
        )}
      </Card>
      {native ? (
        <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>How it works on this phone</Text>
          <Text style={styles.step}>
            1. Tap Turn on accessibility above. Android opens its accessibility list. Tap Lantas, then switch it on.
          </Text>
          <Text style={styles.step}>
            2. Come back to Lantas and keep Mobile control on. In Ask-first mode Lantas still asks before risky
            actions.
          </Text>
          <Text style={styles.step}>
            3. Ask Lantas to do something on the phone: "open YouTube and search for lofi", "turn the volume
            down", "pause the music".
          </Text>
          <Help>
            This follows OpenPhoneUse (MIT): read the screen, decide one step, act, then read again. The screen
            comes back as a numbered list and every action returns the new screen, so weak and strong models can
            do it. Batch runs several steps at once, and element numbers work right after each screen read. Before a
            payment, a security change, a delete or a send, the assistant stops and asks you, and it never types
            your passwords.
          </Help>
        </Card>
      ) : (
        <Card>
          <Text style={[styles.blockTitle, { marginTop: 0 }]}>How to set it up</Text>
          <Text style={styles.step}>
            1. Install the Lantas Android app (the APK) on this phone, then open Settings → Mobile control → Turn
            on accessibility. That lets Lantas control the phone on its own.
          </Text>
          <Text style={styles.step}>
            2. In Expo Go, install Android platform tools (adb) on the computer and connect this phone with a USB
            cable, or turn on Wireless debugging in Android Developer options.
          </Text>
          <Text style={styles.step}>
            3. Allow USB debugging on the phone when Android asks. With wireless debugging, run "adb pair" and
            "adb connect" on the computer.
          </Text>
          <Text style={styles.step}>
            4. On the phone, keep Mobile control on and pair with the computer in Settings → Computer.
          </Text>
        </Card>
      )}
      <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>What works</Text>
        <Help>
          The mobile tool can read the screen, tap by element number, text or point, long-press, type, scroll,
          swipe, press keys, open apps and links, list apps, wait and run a batch of steps. Every action returns
          the fresh screen. Volume, media keys and Music by name use the phone itself in the APK; in Expo Go they
          need the computer link. Screenshots, flashlight, brightness, calls, texts, email, maps, clipboard,
          speech, sharing and phone status work on the phone itself.
        </Help>
        <View style={styles.buttonRow}>
          <Pressable
            style={[styles.ghostBtn, { marginTop: 0 }]}
            onPress={() => open("https://github.com/joungminsung/OpenPhoneUse")}
          >
            <Text style={styles.ghostText}>OpenPhoneUse on GitHub</Text>
          </Pressable>
          <Pressable style={[styles.ghostBtn, { marginTop: 0 }]} onPress={() => open("https://lantas-download.vercel.app")}>
            <Text style={styles.ghostText}>Download Lantas for Android</Text>
          </Pressable>
        </View>
      </Card>
      {native ? <NotchCard status={status} refresh={refresh} /> : null}
      <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>Phone screen tips</Text>
        <Help>
          Ask in plain words: "Open YouTube and search for lofi". Lantas opens the app, reads the screen, taps
          Search, types the words and checks what happened. If a model gets stuck, it sees the new screen after
          every step and can act on element numbers, so try "tap element 4" or "tap Search".
        </Help>
      </Card>
    </>
  );
}

/* ---------------------------------------------------------------- styles */

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#1c1c1d",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 17,
    padding: 14,
    marginBottom: 12,
  },
  blockTitle: { color: colors.text, fontSize: 13, fontWeight: "600", letterSpacing: -0.1, marginBottom: 8 },
  label: { color: colors.text3, fontSize: 11.5, fontWeight: "600", marginBottom: 6, marginTop: 12 },
  help: { color: colors.text3, fontSize: 12, lineHeight: 18, marginTop: 8 },
  permRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  permDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: 6 },
  permIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.045)",
    borderWidth: 1,
    borderColor: colors.line,
  },
  permBadge: { borderRadius: radius.pill, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 3 },
  permOn: { borderColor: "rgba(127,209,139,0.35)", backgroundColor: "rgba(127,209,139,0.10)" },
  permOff: { borderColor: colors.line, backgroundColor: colors.raised2 },
  permBadgeText: { color: colors.text3, fontSize: 10.5, fontWeight: "600" },
  input: {
    backgroundColor: "#151516",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    color: colors.text,
    fontSize: 13.5,
  },
  swatchRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingVertical: 4 },
  swatch: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  swatchOn: { borderWidth: 2, borderColor: colors.text },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  pill: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  pillTextActive: { color: colors.accentInk, fontWeight: "600" },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  toggleTitle: { color: colors.text, fontSize: 13.5 },
  toggleHint: { color: colors.text3, fontSize: 11.5, lineHeight: 16, marginTop: 2 },
  mascotName: { color: colors.text, fontSize: 15, fontWeight: "600", marginTop: 8 },
  mascotBlurb: { color: colors.text3, fontSize: 12, marginTop: 2 },
  mascotGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  mascotCell: {
    width: 96,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingVertical: 8,
    gap: 4,
  },
  mascotCellText: { color: colors.text2, fontSize: 11.5 },
  paletteChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  paletteDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2 },
  paletteText: { color: colors.text2, fontSize: 12 },
  ghostBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 10,
  },
  ghostText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 11,
    paddingHorizontal: 16,
    paddingVertical: 11,
    marginTop: 12,
  },
  primaryText: { color: colors.accentInk, fontSize: 13.5, fontWeight: "600" },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12, alignItems: "center" },
  statusLine: { fontSize: 12.5, lineHeight: 18, marginTop: 8 },
  skillRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9 },
  computerIntro: { color: colors.text3, fontSize: 12.5, lineHeight: 18.5, marginBottom: 4 },
  computerHead: { flexDirection: "row", alignItems: "center", gap: 9 },
  computerName: { color: colors.text, fontSize: 14.5, fontWeight: "600" },
  computerUrl: { color: colors.text3, fontSize: 11.5, marginTop: 2, fontFamily: monoFont },
  computerStatus: { fontSize: 12.5, fontWeight: "500", marginTop: 10 },
  computerMeta: { color: colors.text3, fontSize: 11.5, lineHeight: 17, marginTop: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  message: { fontSize: 12.5, lineHeight: 18, marginTop: 10 },
  foundRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 6,
  },
  foundName: { color: colors.text, fontSize: 13.5, fontWeight: "500" },
  foundUrl: { color: colors.text3, fontSize: 11.5, fontFamily: monoFont },
  step: { color: colors.text2, fontSize: 12.5, lineHeight: 18.5, marginTop: 6 },
});

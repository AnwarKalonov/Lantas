import { Linking, Platform, Share } from "react-native";
import * as Battery from "expo-battery";
import * as Brightness from "expo-brightness";
import { Camera } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as IntentLauncher from "expo-intent-launcher";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Network from "expo-network";
import * as ScreenOrientation from "expo-screen-orientation";
import * as Speech from "expo-speech";
import { captureRef, captureScreen } from "react-native-view-shot";
import { deviceRun, hasNativeDevice } from "./device";
import type { Showcase } from "./types";
import { uiBridge } from "./uiBridge";
import { errorText, normalizeUrl } from "./util";

/**
 * Phone use: the phone actions the assistant can take, replacing the desktop
 * computer tools (volume, screenshot, open apps, clipboard, device info...).
 */

export interface PhoneResult {
  text: string;
  showcase?: Showcase;
}

const VOLUME_HELP =
  "Expo Go cannot change the phone's media volume. Use the hardware volume keys, or ask me to open the sound settings. Volume control works in the built Lantas Android app (the APK).";

// The Lantas APK has a native bridge that sets the media volume itself. Expo Go
// has no media volume API, so there the tool only gives advice.
async function volumeStep(delta: number): Promise<PhoneResult> {
  if (hasNativeDevice()) {
    const out = await deviceRun("volume", { mode: delta > 0 ? "up" : "down", step: Math.round(Math.abs(delta) * 100) });
    return { text: out.text };
  }
  return { text: VOLUME_HELP };
}

export async function takeScreenshot(save = true): Promise<PhoneResult> {
  let uri = "";
  try {
    uri = uiBridge.rootRef.current
      ? await captureRef(uiBridge.rootRef as any, { format: "jpg", quality: 0.92, result: "tmpfile" })
      : await captureScreen({ format: "jpg", quality: 0.92, result: "tmpfile" });
  } catch (error) {
    throw new Error(`The screenshot failed: ${errorText(error)}`);
  }
  let saved = false;
  if (save) {
    try {
      const permission = await MediaLibrary.requestPermissionsAsync();
      if (permission.granted) {
        await MediaLibrary.saveToLibraryAsync(uri);
        saved = true;
      }
    } catch {
      saved = false;
    }
  }
  return {
    text: saved
      ? "Screenshot taken and saved to Photos."
      : "Screenshot taken. Photos permission was not given, so it is only shown in the chat.",
    showcase: {
      kind: "image",
      title: "Screenshot",
      source: "This phone",
      src: uri,
      caption: saved ? "Saved to Photos" : "Not saved to Photos",
    },
  };
}

const APPS: Record<string, { pkg: string; label: string }> = {
  youtube_music: { pkg: "com.google.android.apps.youtube.music", label: "YouTube Music" },
  youtube: { pkg: "com.google.android.youtube", label: "YouTube" },
  spotify: { pkg: "com.spotify.music", label: "Spotify" },
  chrome: { pkg: "com.android.chrome", label: "Chrome" },
  maps: { pkg: "com.google.android.apps.maps", label: "Maps" },
  gmail: { pkg: "com.google.android.gm", label: "Gmail" },
  settings: { pkg: "com.android.settings", label: "Settings" },
  play_store: { pkg: "com.android.vending", label: "Play Store" },
  whatsapp: { pkg: "com.whatsapp", label: "WhatsApp" },
  instagram: { pkg: "com.instagram.android", label: "Instagram" },
  telegram: { pkg: "org.telegram.messenger", label: "Telegram" },
  photos: { pkg: "com.google.android.apps.photos", label: "Photos" },
  calendar: { pkg: "com.google.android.calendar", label: "Calendar" },
  clock: { pkg: "com.google.android.deskclock", label: "Clock" },
  messages: { pkg: "com.google.android.apps.messaging", label: "Messages" },
  phone: { pkg: "com.google.android.dialer", label: "Phone" },
};

const APP_ALIASES: Record<string, string> = {
  yt_music: "youtube_music",
  ytm: "youtube_music",
  yt: "youtube",
  google_maps: "maps",
  gmail: "gmail",
  google: "chrome",
  playstore: "play_store",
  google_play: "play_store",
  gallery: "photos",
  google_photos: "photos",
  text_messages: "messages",
  sms: "messages",
  dialer: "phone",
};

const SETTINGS_PAGES: Record<string, string> = {
  sound: "android.settings.SOUND_SETTINGS",
  volume: "android.settings.SOUND_SETTINGS",
  wifi: "android.settings.WIFI_SETTINGS",
  display: "android.settings.DISPLAY_SETTINGS",
  brightness: "android.settings.DISPLAY_SETTINGS",
  battery: "android.settings.BATTERY_SAVER_SETTINGS",
  location: "android.settings.LOCATION_SOURCE_SETTINGS",
  apps: "android.settings.APPLICATION_SETTINGS",
  applications: "android.settings.APPLICATION_SETTINGS",
  bluetooth: "android.settings.BLUETOOTH_SETTINGS",
  accessibility: "android.settings.ACCESSIBILITY_SETTINGS",
  settings: "android.settings.SETTINGS",
  home: "android.settings.SETTINGS",
};

function normalizeAction(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function normalizeName(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

async function deviceInfo(): Promise<string> {
  const parts: string[] = [];
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (typeof level === "number" && level >= 0) {
      const state = await Battery.getBatteryStateAsync();
      const B: any = Battery;
      const charging = state === B.BatteryState?.CHARGING || state === B.BatteryState?.FULL || (state as number) === 2 || (state as number) === 3;
      parts.push(`Battery: ${Math.round(level * 100)}%${charging ? " (charging)" : ""}`);
    }
  } catch {
    /* battery unavailable */
  }
  try {
    const network = await Network.getNetworkStateAsync();
    const type = String(network.type ?? "").toLowerCase();
    const reachable = network.isInternetReachable;
    parts.push(
      `Network: ${network.isConnected ? `connected${type ? ` (${type})` : ""}${reachable === false ? ", no internet" : ""}` : "not connected"}`,
    );
  } catch {
    /* network unavailable */
  }
  try {
    const address = await Network.getIpAddressAsync();
    if (address && address !== "0.0.0.0") parts.push(`Local IP: ${address}`);
  } catch {
    /* ip unavailable */
  }
  parts.push(`Device: Android ${Platform.Version}`);
  return parts.join("\n");
}

/** Runs one action of the `phone` tool. */
export async function runPhoneAction(args: Record<string, unknown>): Promise<PhoneResult> {
  const action = normalizeAction(args.action);

  switch (action) {
    case "volume_up":
    case "volumeup":
    case "louder":
      return volumeStep(0.1);
    case "volume_down":
    case "volumedown":
    case "quieter":
      return volumeStep(-0.1);
    case "mute":
    case "unmute": {
      if (hasNativeDevice()) {
        const out = await deviceRun("volume", { mode: action === "mute" ? "mute" : "unmute" });
        return { text: out.text };
      }
      return { text: VOLUME_HELP };
    }
    case "set_volume":
    case "volume": {
      const raw = Number(args.level ?? args.value ?? args.percent);
      if (!Number.isFinite(raw)) return { text: "Give a level from 0 to 100." };
      if (hasNativeDevice()) {
        const out = await deviceRun("volume", { mode: "set", level: raw });
        return { text: out.text };
      }
      return { text: VOLUME_HELP };
    }
    case "volume_status":
    case "get_volume": {
      if (hasNativeDevice()) {
        const out = await deviceRun("volume", { mode: "status" });
        return { text: out.text };
      }
      return { text: VOLUME_HELP };
    }
    case "screenshot":
    case "take_screenshot":
    case "capture_screen":
      return takeScreenshot(args.save !== false);
    case "flashlight":
    case "torch": {
      const want = args.on === undefined ? !uiBridge.torchOn() : Boolean(args.on === true || args.on === "on" || args.on === "true" || args.on === 1);
      if (want) {
        const permission = await Camera.requestCameraPermissionsAsync();
        if (!permission.granted) return { text: "Camera permission is needed for the flashlight." };
        uiBridge.setTorch(true);
        return { text: "Flashlight is on." };
      }
      uiBridge.setTorch(false);
      return { text: "Flashlight is off." };
    }
    case "brightness":
    case "set_brightness": {
      const raw = Number(args.level ?? args.value ?? args.percent);
      if (!Number.isFinite(raw)) return { text: "Give a brightness from 0 to 100." };
      const level = Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw));
      await Brightness.setBrightnessAsync(level);
      return { text: `Screen brightness is now ${Math.round(level * 100)}%.` };
    }
    case "vibrate":
    case "haptic":
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      return { text: "Vibrated." };
    case "open_url":
    case "open_link": {
      const raw = String(args.url ?? args.query ?? "").trim();
      if (!raw) return { text: "Give a URL to open." };
      const url = normalizeUrl(raw) ?? raw;
      await Linking.openURL(url);
      return { text: `Opened ${url}` };
    }
    case "open_app": {
      const name = normalizeName(args.app ?? args.name ?? args.package);
      if (!name) return { text: "Say which app to open." };
      if (name === "camera") {
        if (Platform.OS === "android") {
          await IntentLauncher.startActivityAsync("android.media.action.STILL_IMAGE_CAMERA");
          return { text: "Opened Camera." };
        }
        await Linking.openURL("camera://");
        return { text: "Opened Camera." };
      }
      if (hasNativeDevice()) {
        const opened = await deviceRun("open_app", {
          app: String(args.app ?? args.name ?? args.package ?? ""),
          package: String(args.package ?? ""),
        });
        if (opened.ok) return { text: opened.text };
      }
      const key = APP_ALIASES[name] ?? name;
      const app = APPS[key];
      if (!app) {
        return {
          text: `I do not know the app "${String(args.app ?? "")}". Known apps: ${Object.values(APPS)
            .map((item) => item.label)
            .join(", ")}, Camera.`,
        };
      }
      if (Platform.OS === "android") {
        IntentLauncher.openApplication(app.pkg);
        return { text: `Opened ${app.label}.` };
      }
      await Linking.openURL("app-settings:");
      return { text: `Opening apps by name needs Android.` };
    }
    case "open_settings": {
      const target = normalizeName(args.target ?? args.page ?? "settings");
      if (Platform.OS !== "android") {
        await Linking.openSettings();
        return { text: "Opened the app settings." };
      }
      const settingAction = SETTINGS_PAGES[target] ?? "android.settings.SETTINGS";
      await IntentLauncher.startActivityAsync(settingAction);
      return { text: `Opened the ${target === "settings" ? "settings" : `${target} settings`} screen.` };
    }
    case "call":
    case "dial": {
      const number = String(args.number ?? args.to ?? "").replace(/[^\d+*#]/g, "");
      if (!number) return { text: "Give a phone number to call." };
      await Linking.openURL(`tel:${number}`);
      return { text: `Opened the dialer for ${number}.` };
    }
    case "sms":
    case "text": {
      const number = String(args.number ?? args.to ?? "").replace(/[^\d+*#]/g, "");
      if (!number) return { text: "Give a phone number for the message." };
      const body = String(args.body ?? args.message ?? "");
      await Linking.openURL(`sms:${number}${body ? `?body=${encodeURIComponent(body)}` : ""}`);
      return { text: `Opened Messages for ${number}.` };
    }
    case "email":
    case "mail": {
      const to = String(args.to ?? args.email ?? "").trim();
      if (!to) return { text: "Give an email address." };
      const query: string[] = [];
      if (args.subject) query.push(`subject=${encodeURIComponent(String(args.subject))}`);
      if (args.body) query.push(`body=${encodeURIComponent(String(args.body))}`);
      await Linking.openURL(`mailto:${to}${query.length ? `?${query.join("&")}` : ""}`);
      return { text: `Opened the mail app for ${to}.` };
    }
    case "maps":
    case "map":
    case "directions": {
      const query = String(args.query ?? args.place ?? args.address ?? "").trim();
      if (!query) return { text: "Give a place or address." };
      const url =
        Platform.OS === "android"
          ? `geo:0,0?q=${encodeURIComponent(query)}`
          : `https://maps.apple.com/?q=${encodeURIComponent(query)}`;
      await Linking.openURL(url);
      return { text: `Opened Maps for "${query}".` };
    }
    case "clipboard_get":
    case "read_clipboard": {
      const value = await Clipboard.getStringAsync();
      return { text: value ? `Clipboard:\n${value.slice(0, 2000)}` : "The clipboard is empty." };
    }
    case "clipboard_set":
    case "copy": {
      const text = String(args.text ?? args.value ?? "");
      if (!text) return { text: "Give the text to copy." };
      await Clipboard.setStringAsync(text);
      return { text: "Copied to the clipboard." };
    }
    case "speak":
    case "say": {
      const text = String(args.text ?? args.message ?? "").trim();
      if (!text) return { text: "Give the text to speak." };
      Speech.stop();
      Speech.speak(text.slice(0, 2000), { language: "en-US" });
      return { text: "Speaking." };
    }
    case "rotate":
    case "orientation": {
      const raw = normalizeName(args.orientation ?? args.mode ?? "landscape");
      if (raw === "unlock" || raw === "auto") {
        await ScreenOrientation.unlockAsync();
        return { text: "Rotation unlocked." };
      }
      const lock = raw === "portrait" ? ScreenOrientation.OrientationLock.PORTRAIT_UP : ScreenOrientation.OrientationLock.LANDSCAPE;
      await ScreenOrientation.lockAsync(lock);
      return { text: `Screen rotated to ${raw === "portrait" ? "portrait" : "landscape"}.` };
    }
    case "share": {
      const text = String(args.text ?? args.message ?? "").trim();
      if (!text) return { text: "Give the text to share." };
      await Share.share({ message: text });
      return { text: "Opened the share sheet." };
    }
    case "device_info":
    case "status":
    case "battery":
    case "info":
      return { text: await deviceInfo() };
    default:
      return {
        text: `Unknown phone action "${String(args.action ?? "")}". Phone actions: volume_up, volume_down, mute, unmute, set_volume, volume_status, screenshot, flashlight, brightness, vibrate, open_url, open_app, open_settings, call, sms, email, maps, clipboard_get, clipboard_set, speak, rotate, share, device_info.`,
      };
  }
}

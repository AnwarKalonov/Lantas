import { NativeModules, Platform } from "react-native";
import type { Showcase } from "./types";

/**
 * The Lantas native bridge. It exists only in the built Lantas Android app (the
 * APK), not in Expo Go. It carries Android's accessibility service (adapted
 * from OpenPhoneUse, MIT), the Lantas notch at the camera, real media volume
 * and media keys, all-files access and opening any installed app.
 */

export interface DeviceStatus {
  /** The Lantas APK is running with its native bridge. */
  native: boolean;
  /** Android's accessibility service for Lantas is switched on. */
  accessibility: boolean;
  /** Lantas has "All files access" on this phone. */
  allFiles: boolean;
  sdk: number;
  /** Media volume, 0 to 100. */
  volume: number;
  muted?: boolean;
  /** Fallback: Lantas may draw over other apps (the notch sits below the status bar). */
  overlay?: boolean;
  /** The notch overlay is showing right now. */
  notch?: boolean;
}

/** Look, placement and widget switches of the native notch. */
export interface NotchConfig {
  /** 0 Black, 1 Graphite, 2 Frosted, 3 Outlined, 4 Lantas. */
  style: number;
  /** 0 Compact, 1 Standard, 2 Large. */
  size: number;
  /** True: nothing shows at rest; tap the camera to open. */
  hidden: boolean;
  /** Position offset from the camera cutout, in dp. */
  offX: number;
  offY: number;
  widgets: {
    music: boolean;
    notifications: boolean;
    timer: boolean;
    clock: boolean;
    battery: boolean;
    alarm: boolean;
  };
}

export interface DeviceResult {
  ok: boolean;
  text: string;
  /** Base64 JPEG of the screen, when the action took one. */
  screenshot?: string | null;
  packageName?: string | null;
  width?: number;
  height?: number;
}

export type DeviceSetting = "accessibility" | "files" | "battery" | "notifications" | "overlay" | "app";

interface NativeDeviceModule {
  status(): Promise<string>;
  openSettings(target: string): Promise<string>;
  run(action: string, args: Record<string, unknown>): Promise<string>;
}

const mod: NativeDeviceModule | undefined =
  Platform.OS === "android" ? (NativeModules.LantasDevice as NativeDeviceModule | undefined) : undefined;

/** True in the built Lantas APK. False in Expo Go and on other platforms. */
export function hasNativeDevice(): boolean {
  return Boolean(mod && typeof mod.run === "function");
}

const NO_DEVICE: DeviceStatus = { native: false, accessibility: false, allFiles: false, sdk: 0, volume: 0 };

export async function deviceStatus(): Promise<DeviceStatus> {
  if (!hasNativeDevice()) return NO_DEVICE;
  try {
    const parsed = JSON.parse(await mod!.status()) as Partial<DeviceStatus>;
    return {
      native: parsed.native !== false,
      accessibility: Boolean(parsed.accessibility),
      allFiles: Boolean(parsed.allFiles),
      sdk: Number(parsed.sdk ?? 0),
      volume: Number(parsed.volume ?? 0),
      muted: Boolean(parsed.muted),
      overlay: Boolean(parsed.overlay),
      notch: Boolean(parsed.notch),
    };
  } catch {
    return { ...NO_DEVICE, native: true };
  }
}

export async function deviceRun(action: string, args: Record<string, unknown> = {}): Promise<DeviceResult> {
  if (!hasNativeDevice()) {
    return { ok: false, text: "This needs the built Lantas Android app, not Expo Go." };
  }
  try {
    const parsed = JSON.parse(await mod!.run(action, args)) as Partial<DeviceResult>;
    return {
      ok: Boolean(parsed.ok),
      text: String(parsed.text ?? (parsed.ok ? "Done." : "The phone did not do that.")),
      screenshot: typeof parsed.screenshot === "string" ? parsed.screenshot : null,
      packageName: typeof parsed.packageName === "string" ? parsed.packageName : null,
      width: typeof parsed.width === "number" ? parsed.width : undefined,
      height: typeof parsed.height === "number" ? parsed.height : undefined,
    };
  } catch (error) {
    return { ok: false, text: `The native phone action failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export async function openDeviceSettings(target: DeviceSetting): Promise<void> {
  if (!hasNativeDevice()) return;
  try {
    await mod!.openSettings(target);
  } catch {
    /* the button is a shortcut; nothing breaks when a settings page is missing */
  }
}

/**
 * Shows the agent's state in the notch overlay: "thinking" with the current
 * step, "done" with the reply, "error" when it stopped. No-op outside the APK.
 */
export type NotchState = "idle" | "thinking" | "done" | "error";

export async function notchUpdate(state: NotchState, title = "", detail = "", prompt = ""): Promise<void> {
  if (!hasNativeDevice()) return;
  try {
    await deviceRun("notch", {
      state,
      title: title.slice(0, 80),
      detail: detail.slice(0, 400),
      ...(prompt ? { prompt: prompt.slice(0, 240) } : {}),
    });
  } catch {
    /* the notch is a nicety; an agent run must not fail when it is off */
  }
}

/**
 * Takes the prompt typed in the notch AI page, once. The native side clears it
 * on read, so polling, the event and the cold-start check never run it twice.
 */
export async function takeNotchPrompt(): Promise<string> {
  if (!hasNativeDevice()) return "";
  try {
    const out = await deviceRun("notch", { action: "takePrompt" });
    return out.ok ? out.text.trim() : "";
  } catch {
    return "";
  }
}

function parseNotchConfig(raw: string): NotchConfig | null {
  try {
    const id = JSON.parse(raw) as Partial<NotchConfig>;
    const w = (id.widgets ?? {}) as Partial<NotchConfig["widgets"]>;
    return {
      style: Number(id.style ?? 0),
      size: Number(id.size ?? 1),
      hidden: id.hidden !== false,
      offX: Number(id.offX ?? 0),
      offY: Number(id.offY ?? 0),
      widgets: {
        music: w.music !== false,
        notifications: w.notifications !== false,
        timer: w.timer !== false,
        clock: w.clock !== false,
        battery: w.battery !== false,
        alarm: w.alarm !== false,
      },
    };
  } catch {
    return null;
  }
}

/** Reads the saved notch look and widgets (works even while the notch is off). */
export async function notchSettings(): Promise<NotchConfig | null> {
  if (!hasNativeDevice()) return null;
  const out = await deviceRun("notch", { action: "getconfig" });
  return out.ok ? parseNotchConfig(out.text) : null;
}

/** Saves a notch config patch and applies it live when the notch is on. */
export async function notchConfigure(patch: Record<string, unknown>): Promise<NotchConfig | null> {
  if (!hasNativeDevice()) return null;
  const out = await deviceRun("notch", { action: "configure", ...patch });
  return out.ok ? parseNotchConfig(out.text) : null;
}

/** Opens the Customize page right on the notch. */
export async function notchCustomize(): Promise<DeviceResult> {
  return deviceRun("notch", { action: "customize" });
}

/** Enters placement mode: drag the notch, then tap Done. */
export async function notchPlace(): Promise<DeviceResult> {
  return deviceRun("notch", { action: "place" });
}

/**
 * Turns the notch on or off. Accessibility lets it sit over the camera; display
 * over other apps is the fallback below the status bar.
 */
export async function syncNotch(enabled: boolean): Promise<boolean> {
  if (!hasNativeDevice()) return false;
  if (!enabled) {
    try {
      await deviceRun("notch", { action: "disable" });
    } catch {
      /* already off */
    }
    return false;
  }
  const status = await deviceStatus();
  if (!status.accessibility && !status.overlay) return false;
  const out = await deviceRun("notch", { action: "enable", state: "idle" });
  return out.ok;
}

/** The screenshot card for a screen read. */
export function screenshotShowcase(base64: string, title = "Phone screen"): Showcase {
  return {
    kind: "image",
    title,
    source: "This phone",
    src: `data:image/jpeg;base64,${base64}`,
    caption: "Live screen",
  };
}

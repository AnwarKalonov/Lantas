import { Platform } from "react-native";

/** The same neutral ramp and ink accent as the Lantas desktop app. */
export const colors = {
  bg: "#171717",
  surface: "#171717",
  raised: "#1e1e1e",
  raised2: "#242424",
  overlay: "#1e1e1e",
  line: "rgba(255, 255, 255, 0.07)",
  lineStrong: "rgba(255, 255, 255, 0.14)",
  text: "#ececee",
  text2: "#a3a6ab",
  text3: "#7c7f85",
  text4: "#5a5d63",
  accent: "#ececee",
  accentInk: "#101012",
  brand: "#8ab4f8",
  ok: "#7fd18b",
  warn: "#e3b26f",
  err: "#ef8f87",
  codeBg: "rgba(255, 255, 255, 0.055)",
  userBubble: "#262628",
  toolBg: "#1c1c1d",
  sel: "rgba(255, 255, 255, 0.055)",
  backdrop: "rgba(0, 0, 0, 0.55)",
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
};

export const monoFont = Platform.OS === "android" ? "monospace" : "Courier";
export const serifFont = Platform.OS === "android" ? "serif" : "Georgia";

export const MASCOT_BODY = "#e9eaec";
export const MASCOT_INK = "#66686c";
export const MASCOT_SHADOW = "#5a5c60";

/** The accent choices, the same ids as the desktop app's Appearance settings. */
export const ACCENTS: Array<{ id: "blue" | "violet" | "green" | "amber" | "rose" | "mono"; label: string; color: string }> = [
  { id: "blue", label: "Blue", color: "#8ab4f8" },
  { id: "violet", label: "Violet", color: "#b9a2ff" },
  { id: "green", label: "Green", color: "#7fd18b" },
  { id: "amber", label: "Amber", color: "#e3b26f" },
  { id: "rose", label: "Rose", color: "#f09aa8" },
  { id: "mono", label: "Mono", color: "#ececee" },
];

export function accentColor(id: string | undefined): string {
  return ACCENTS.find((item) => item.id === id)?.color ?? colors.brand;
}

/** Chat text sizes, shared with the desktop app's chatSize setting. */
export const CHAT_SIZES: Record<string, { label: string; text: number; line: number }> = {
  small: { label: "Small", text: 13.5, line: 20 },
  default: { label: "Default", text: 15, line: 22 },
  large: { label: "Large", text: 17, line: 25 },
};

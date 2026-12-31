/**
 * Boring Notch settings, ported from TheBoredTeam/boring.notch
 * (boringNotch/models/Constants.swift, enums/generic.swift,
 *  components/Settings/SettingsView.swift). GPL-3.0; see THIRD_PARTY_NOTICES.md.
 *
 * The keys keep Boring Notch's names so a setting can be traced back to the
 * upstream source. Boring Notch uses the `Defaults` library; Lantas stores the
 * same keys inside `settings.notch.boring`.
 */
import type {
  BoringHeightMode,
  BoringHideNotchOption,
  BoringMediaController,
  BoringMirrorShape,
  BoringMusicControl,
  BoringNotchSettings,
  BoringOptionKeyAction,
  BoringSliderColor,
  BoringSneakPeekStyle,
} from "./types";

export const BORING_HEIGHT_MODES: BoringHeightMode[] = [
  "matchRealNotchSize",
  "matchMenuBar",
  "custom",
];

export const BORING_MIRROR_SHAPES: BoringMirrorShape[] = ["rectangle", "circle"];

export const BORING_SLIDER_COLORS: BoringSliderColor[] = ["white", "albumArt", "accent"];

export const BORING_SNEAK_PEEK_STYLES: BoringSneakPeekStyle[] = ["standard", "inline"];

export const BORING_HIDE_OPTIONS: BoringHideNotchOption[] = ["always", "nowPlayingOnly", "never"];

export const BORING_OPTION_KEY_ACTIONS: BoringOptionKeyAction[] = [
  "openSettings",
  "showHUD",
  "none",
];

export const BORING_MEDIA_CONTROLLERS: BoringMediaController[] = [
  "nowPlaying",
  "spotify",
  "appleMusic",
  "youtubeMusic",
];

export const BORING_MUSIC_CONTROLS: BoringMusicControl[] = [
  "shuffle",
  "previous",
  "playPause",
  "next",
  "repeatMode",
  "volume",
  "favorite",
  "goBackward",
  "goForward",
  "none",
];

/** Boring Notch's Defaults values (Constants.swift) and coordinator defaults. */
export const BORING_DEFAULTS: BoringNotchSettings = {
  // General
  showMenuBarIcon: true,
  launchAtLogin: false,
  showOnAllDisplays: false,
  preferredDisplay: "",
  automaticallySwitchDisplay: true,
  notchHeightMode: "matchRealNotchSize",
  notchHeight: 32,
  nonNotchHeightMode: "matchMenuBar",
  nonNotchHeight: 32,
  enableGestures: true,
  closeGestureEnabled: true,
  gestureSensitivity: 200,
  openNotchOnHover: true,
  enableHaptics: true,
  alwaysShowTabs: true,
  rememberLastTab: false,
  minimumHoverDuration: 0.3,
  // Lantas: hide the notch while chosen apps are in front (off by default).
  hideForApps: false,
  hideForAllApps: false,
  hiddenApps: [],
  // Appearance
  settingsIconInNotch: true,
  coloredSpectrogram: true,
  playerColorTinting: true,
  lightingEffect: true,
  sliderColor: "white",
  useMusicVisualizer: true,
  showMirror: false,
  mirrorShape: "rectangle",
  showNotHumanFace: false,
  enableShadow: true,
  cornerRadiusScaling: true,
  // Media
  mediaController: "nowPlaying",
  musicLiveActivityEnabled: true,
  enableSneakPeek: false,
  sneakPeekStyles: "standard",
  waitInterval: 3,
  hideNotchOption: "nowPlayingOnly",
  enableLyrics: false,
  showShuffleAndRepeat: false,
  musicControlSlots: ["none", "previous", "playPause", "next", "none"],
  // Calendar
  showCalendar: false,
  hideCompletedReminders: true,
  hideAllDayEvents: false,
  autoScrollToNextEvent: true,
  showFullEventTitles: false,
  calendarSelection: "all",
  hiddenCalendars: [],
  // HUD
  hudReplacement: false,
  optionKeyAction: "openSettings",
  enableGradient: false,
  systemEventIndicatorShadow: false,
  systemEventIndicatorUseAccent: false,
  showOpenNotchHUD: true,
  showOpenNotchHUDPercentage: true,
  inlineHUD: false,
  showClosedNotchHUDPercentage: false,
  // Battery
  showPowerStatusNotifications: true,
  showBatteryIndicator: true,
  showBatteryPercentage: true,
  showPowerStatusIcons: true,
  // Shelf
  boringShelf: true,
  openShelfByDefault: true,
  shelfTapToOpen: true,
  quickShareProvider: "AirDrop",
  copyOnDrag: false,
  autoRemoveShelfItems: false,
  expandedDragDetection: true,
  // Shortcuts (KeyboardShortcuts records; empty means not set)
  toggleSneakPeek: "",
  toggleNotchOpen: "",
  // Advanced
  useCustomAccentColor: false,
  customAccentColor: "#ffffff",
  extendHoverArea: false,
  hideTitleBar: true,
  showOnLockScreen: false,
  hideFromScreenRecording: false,
};

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function pick<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function hex(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function normalizeBoringNotch(raw: any): BoringNotchSettings {
  const source = raw && typeof raw === "object" ? raw : {};
  const d = BORING_DEFAULTS;
  const controls: BoringMusicControl[] = Array.isArray(source.musicControlSlots)
    ? source.musicControlSlots.filter((item: unknown): item is BoringMusicControl =>
        typeof item === "string" && (BORING_MUSIC_CONTROLS as string[]).includes(item),
      )
    : d.musicControlSlots;
  const hiddenCalendars: string[] = Array.isArray(source.hiddenCalendars)
    ? source.hiddenCalendars.filter((item: unknown): item is string => typeof item === "string")
    : d.hiddenCalendars;
  const rawHiddenApps: unknown[] = Array.isArray(source.hiddenApps) ? source.hiddenApps : [];
  const hiddenApps: string[] = Array.from(
    new Set(
      rawHiddenApps
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, 200);
  return {
    showMenuBarIcon: bool(source.showMenuBarIcon, d.showMenuBarIcon),
    launchAtLogin: bool(source.launchAtLogin, d.launchAtLogin),
    showOnAllDisplays: bool(source.showOnAllDisplays, d.showOnAllDisplays),
    preferredDisplay: text(source.preferredDisplay, d.preferredDisplay),
    automaticallySwitchDisplay: bool(source.automaticallySwitchDisplay, d.automaticallySwitchDisplay),
    notchHeightMode: pick(source.notchHeightMode, BORING_HEIGHT_MODES, d.notchHeightMode),
    notchHeight: num(source.notchHeight, d.notchHeight, 15, 45),
    nonNotchHeightMode: pick(source.nonNotchHeightMode, BORING_HEIGHT_MODES, d.nonNotchHeightMode),
    nonNotchHeight: num(source.nonNotchHeight, d.nonNotchHeight, 0, 40),
    enableGestures: bool(source.enableGestures, d.enableGestures),
    closeGestureEnabled: bool(source.closeGestureEnabled, d.closeGestureEnabled),
    gestureSensitivity: Math.round(num(source.gestureSensitivity, d.gestureSensitivity, 100, 300) / 100) * 100,
    openNotchOnHover: bool(source.openNotchOnHover, d.openNotchOnHover),
    enableHaptics: bool(source.enableHaptics, d.enableHaptics),
    alwaysShowTabs: bool(source.alwaysShowTabs, d.alwaysShowTabs),
    rememberLastTab: bool(source.rememberLastTab, d.rememberLastTab),
    minimumHoverDuration: Math.round(num(source.minimumHoverDuration, d.minimumHoverDuration, 0, 1) * 10) / 10,
    hideForApps: bool(source.hideForApps, d.hideForApps),
    hideForAllApps: bool(source.hideForAllApps, d.hideForAllApps),
    hiddenApps,
    settingsIconInNotch: bool(source.settingsIconInNotch, d.settingsIconInNotch),
    coloredSpectrogram: bool(source.coloredSpectrogram, d.coloredSpectrogram),
    playerColorTinting: bool(source.playerColorTinting, d.playerColorTinting),
    lightingEffect: bool(source.lightingEffect, d.lightingEffect),
    sliderColor: pick(source.sliderColor, BORING_SLIDER_COLORS, d.sliderColor),
    useMusicVisualizer: bool(source.useMusicVisualizer, d.useMusicVisualizer),
    showMirror: bool(source.showMirror, d.showMirror),
    mirrorShape: pick(source.mirrorShape, BORING_MIRROR_SHAPES, d.mirrorShape),
    showNotHumanFace: bool(source.showNotHumanFace, d.showNotHumanFace),
    enableShadow: bool(source.enableShadow, d.enableShadow),
    cornerRadiusScaling: bool(source.cornerRadiusScaling, d.cornerRadiusScaling),
    mediaController: pick(source.mediaController, BORING_MEDIA_CONTROLLERS, d.mediaController),
    musicLiveActivityEnabled: bool(source.musicLiveActivityEnabled, d.musicLiveActivityEnabled),
    enableSneakPeek: bool(source.enableSneakPeek, d.enableSneakPeek),
    sneakPeekStyles: pick(source.sneakPeekStyles, BORING_SNEAK_PEEK_STYLES, d.sneakPeekStyles),
    waitInterval: Math.round(num(source.waitInterval, d.waitInterval, 0, 10)),
    hideNotchOption: pick(source.hideNotchOption, BORING_HIDE_OPTIONS, d.hideNotchOption),
    enableLyrics: bool(source.enableLyrics, d.enableLyrics),
    showShuffleAndRepeat: bool(source.showShuffleAndRepeat, d.showShuffleAndRepeat),
    musicControlSlots: controls,
    showCalendar: bool(source.showCalendar, d.showCalendar),
    hideCompletedReminders: bool(source.hideCompletedReminders, d.hideCompletedReminders),
    hideAllDayEvents: bool(source.hideAllDayEvents, d.hideAllDayEvents),
    autoScrollToNextEvent: bool(source.autoScrollToNextEvent, d.autoScrollToNextEvent),
    showFullEventTitles: bool(source.showFullEventTitles, d.showFullEventTitles),
    calendarSelection: source.calendarSelection === "selected" ? "selected" : "all",
    hiddenCalendars,
    hudReplacement: bool(source.hudReplacement, d.hudReplacement),
    optionKeyAction: pick(source.optionKeyAction, BORING_OPTION_KEY_ACTIONS, d.optionKeyAction),
    enableGradient: bool(source.enableGradient, d.enableGradient),
    systemEventIndicatorShadow: bool(source.systemEventIndicatorShadow, d.systemEventIndicatorShadow),
    systemEventIndicatorUseAccent: bool(
      source.systemEventIndicatorUseAccent,
      d.systemEventIndicatorUseAccent,
    ),
    showOpenNotchHUD: bool(source.showOpenNotchHUD, d.showOpenNotchHUD),
    showOpenNotchHUDPercentage: bool(
      source.showOpenNotchHUDPercentage,
      d.showOpenNotchHUDPercentage,
    ),
    inlineHUD: bool(source.inlineHUD, d.inlineHUD),
    showClosedNotchHUDPercentage: bool(
      source.showClosedNotchHUDPercentage,
      d.showClosedNotchHUDPercentage,
    ),
    showPowerStatusNotifications: bool(
      source.showPowerStatusNotifications,
      d.showPowerStatusNotifications,
    ),
    showBatteryIndicator: bool(source.showBatteryIndicator, d.showBatteryIndicator),
    showBatteryPercentage: bool(source.showBatteryPercentage, d.showBatteryPercentage),
    showPowerStatusIcons: bool(source.showPowerStatusIcons, d.showPowerStatusIcons),
    boringShelf: bool(source.boringShelf, d.boringShelf),
    openShelfByDefault: bool(source.openShelfByDefault, d.openShelfByDefault),
    shelfTapToOpen: bool(source.shelfTapToOpen, d.shelfTapToOpen),
    quickShareProvider: text(source.quickShareProvider, d.quickShareProvider),
    copyOnDrag: bool(source.copyOnDrag, d.copyOnDrag),
    autoRemoveShelfItems: bool(source.autoRemoveShelfItems, d.autoRemoveShelfItems),
    expandedDragDetection: bool(source.expandedDragDetection, d.expandedDragDetection),
    toggleSneakPeek: text(source.toggleSneakPeek, d.toggleSneakPeek),
    toggleNotchOpen: text(source.toggleNotchOpen, d.toggleNotchOpen),
    useCustomAccentColor: bool(source.useCustomAccentColor, d.useCustomAccentColor),
    customAccentColor: hex(source.customAccentColor, d.customAccentColor),
    extendHoverArea: bool(source.extendHoverArea, d.extendHoverArea),
    hideTitleBar: bool(source.hideTitleBar, d.hideTitleBar),
    showOnLockScreen: bool(source.showOnLockScreen, d.showOnLockScreen),
    hideFromScreenRecording: bool(source.hideFromScreenRecording, d.hideFromScreenRecording),
  };
}

/** English labels for Boring Notch's enum values, as its Settings page shows them. */
export const BORING_HEIGHT_LABELS: Record<BoringHeightMode, string> = {
  matchRealNotchSize: "Match real notch height",
  matchMenuBar: "Match menu bar height",
  custom: "Custom height",
};

export const BORING_SLIDER_LABELS: Record<BoringSliderColor, string> = {
  white: "White",
  albumArt: "Match album art",
  accent: "Accent color",
};

export const BORING_SNEAK_PEEK_LABELS: Record<BoringSneakPeekStyle, string> = {
  standard: "Default",
  inline: "Inline",
};

export const BORING_HIDE_LABELS: Record<BoringHideNotchOption, string> = {
  always: "Hide for all apps",
  nowPlayingOnly: "Hide for media app only",
  never: "Never hide",
};

export const BORING_OPTION_KEY_LABELS: Record<BoringOptionKeyAction, string> = {
  openSettings: "Open System Settings",
  showHUD: "Show HUD",
  none: "No Action",
};

export const BORING_MEDIA_LABELS: Record<BoringMediaController, string> = {
  nowPlaying: "Now Playing",
  spotify: "Spotify",
  appleMusic: "Apple Music",
  youtubeMusic: "YouTube Music",
};

export const BORING_MIRROR_LABELS: Record<BoringMirrorShape, string> = {
  rectangle: "Square",
  circle: "Circle",
};

export const BORING_MUSIC_LABELS: Record<BoringMusicControl, string> = {
  shuffle: "Shuffle",
  previous: "Previous",
  playPause: "Play / Pause",
  next: "Next",
  repeatMode: "Repeat",
  volume: "Volume",
  favorite: "Favorite",
  goBackward: "Back 15s",
  goForward: "Forward 15s",
  none: "None",
};

/** Boring Notch's Accent presets (SettingsView.swift, PresetAccentColor). */
export const BORING_ACCENTS: { id: string; label: string; color: string }[] = [
  { id: "blue", label: "Blue", color: "#007aff" },
  { id: "purple", label: "Purple", color: "#af52de" },
  { id: "pink", label: "Pink", color: "#ff2d55" },
  { id: "red", label: "Red", color: "#ff453a" },
  { id: "orange", label: "Orange", color: "#ff9500" },
  { id: "yellow", label: "Yellow", color: "#ffcc00" },
  { id: "green", label: "Green", color: "#66d21d" },
  { id: "graphite", label: "Graphite", color: "#8e8e93" },
];

export const BORING_SHARE_PROVIDERS = ["AirDrop", "Mail", "Messages"];

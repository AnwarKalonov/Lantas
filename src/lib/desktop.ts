/**
 * Fast desktop commands, adapted from OpenSky (vendor/opensky, MIT):
 * `app/commands.js`, `app/shortcuts.js` and `app/main.js` (openLocal, act).
 *
 * Two jobs:
 * 1. Parse short requests such as "open TextEdit", or
 *    "open TextEdit and make a new file and type hello" into validated steps.
 * 2. Run the steps directly against the native input functions, with no model
 *    call and no screenshot. This is the fast path for app control.
 */
import {
  clickScreen,
  ensureScreenTargetApp,
  holdScreenMouse,
  moveScreenPointer,
  moveScreenPointerFast,
  newPath,
  openScreenTarget,
  openScreenTargetBackground,
  pressScreenKey,
  readScreenTree,
  releaseScreenMouse,
  rememberScreenApp,
  screenInfo,
  screenPointer,
  scrollScreen,
  showScreenCursor,
  typeScreenText,
} from "./screenControl";
import {
  backgroundClick,
  backgroundKey,
  backgroundType,
  browserJs,
  openExternal,
} from "./native";

export type MediaAction =
  | "play"
  | "pause"
  | "toggle"
  | "seek-forward"
  | "seek-back"
  | "seek-half"
  | "mute"
  | "unmute"
  | "fullscreen"
  | "next"
  | "previous"
  | "volume-up"
  | "volume-down"
  | "speed-up"
  | "speed-down";

export type DesktopStep = (
  | { action: "open"; text: string }
  | { action: "open_url"; url: string; app?: string }
  | { action: "media"; name: MediaAction; seconds?: number; app?: string }
  | { action: "wait"; ms?: number }
  | { action: "press"; text: string }
  | { action: "type"; text: string }
  | { action: "click" | "double_click" | "right_click"; x?: number; y?: number }
  | { action: "drag"; x?: number; y?: number; toX: number; toY: number; ms?: number; button?: "left" | "right" }
  | { action: "hold"; x?: number; y?: number; ms?: number; button?: "left" | "right" }
  | { action: "scroll"; dy: number }
  | { action: "move"; x: number; y: number }
) & {
  /** OpenSky's declared effect on a model step: none, pay, delete, run, send, move, agree. */
  effect?: string;
};

export interface DesktopResult {
  ok: boolean;
  summary: string;
  content: string;
  resource: string;
}

/** Installed app names that the fast path may open, keyed by loose names. */
const PROGRAMS: Record<string, string> = {
  calendar: "Calendar",
  mail: "Mail",
  calculator: "Calculator",
  notes: "Notes",
  files: "Finder",
  finder: "Finder",
  browser: "Safari",
  safari: "Safari",
  settings: "System Settings",
  "system settings": "System Settings",
  "system preferences": "System Settings",
  music: "Music",
  camera: "Photo Booth",
  "photo booth": "Photo Booth",
  spotify: "Spotify",
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  slack: "Slack",
  discord: "Discord",
  textedit: "TextEdit",
  texteditor: "TextEdit",
  "text editer": "TextEdit",
  "text edit": "TextEdit",
  "text editor": "TextEdit",
  notepad: "TextEdit",
  terminal: "Terminal",
  vscode: "Visual Studio Code",
  "vs code": "Visual Studio Code",
  code: "Visual Studio Code",
  "visual studio code": "Visual Studio Code",
  word: "Microsoft Word",
  "microsoft word": "Microsoft Word",
  excel: "Microsoft Excel",
  "microsoft excel": "Microsoft Excel",
  powerpoint: "Microsoft PowerPoint",
  "microsoft powerpoint": "Microsoft PowerPoint",
  preview: "Preview",
  messages: "Messages",
  facetime: "FaceTime",
  photos: "Photos",
  reminders: "Reminders",
  maps: "Maps",
  weather: "Weather",
  clock: "Clock",
  "app store": "App Store",
  appstore: "App Store",
  books: "Books",
  podcasts: "Podcasts",
  news: "News",
  stocks: "Stocks",
  pages: "Pages",
  numbers: "Numbers",
  keynote: "Keynote",
  notion: "Notion",
  figma: "Figma",
  obsidian: "Obsidian",
  xcode: "Xcode",
  cursor: "Cursor",
  warp: "Warp",
};

/**
 * Known sites the fast path opens directly in a browser. A bare domain such as
 * `github.com` works too, so the model is never needed for "open youtube".
 */
const SITES: Record<string, string> = {
  youtube: "https://www.youtube.com",
  yt: "https://www.youtube.com",
  google: "https://www.google.com",
  gmail: "https://mail.google.com",
  github: "https://github.com",
  reddit: "https://www.reddit.com",
  twitter: "https://x.com",
  x: "https://x.com",
  netflix: "https://www.netflix.com",
  maps: "https://maps.google.com",
  "google maps": "https://maps.google.com",
  drive: "https://drive.google.com",
  "google drive": "https://drive.google.com",
  docs: "https://docs.google.com",
  "google docs": "https://docs.google.com",
  chatgpt: "https://chatgpt.com",
  spotify: "https://open.spotify.com",
  whatsapp: "https://web.whatsapp.com",
  linkedin: "https://www.linkedin.com",
  instagram: "https://www.instagram.com",
  amazon: "https://www.amazon.com",
  wikipedia: "https://www.wikipedia.org",
  twitch: "https://www.twitch.tv",
};

/** Finder folders the fast path may open. */
const FOLDERS: Record<string, string> = {
  desktop: "Desktop",
  downloads: "Downloads",
  documents: "Documents",
  pictures: "Pictures",
  movies: "Movies",
  videos: "Movies",
  music: "Music",
  home: "~",
  applications: "/Applications",
};

/** Same aliases OpenSky maps before looking a program up. */
const ALIASES: Record<string, string> = {
  safari: "browser",
  "web browser": "browser",
  "default browser": "browser",
  "google chrome": "chrome",
  finder: "files",
  "file explorer": "files",
  "system preferences": "settings",
  "photo booth": "camera",
  "apple music": "music",
  "visual studio code": "vscode",
  "vs code": "vscode",
};

/** Maps a loose app or folder name onto the real app name or folder path. */
export function resolveOpenTarget(raw: string): { kind: "app" | "folder"; target: string } | null {
  const name = raw
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\.app$/i, "")
    .toLowerCase();
  if (!name) return null;
  const aliased = Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
  if (Object.hasOwn(FOLDERS, aliased)) {
    return { kind: "folder", target: FOLDERS[aliased] };
  }
  if (Object.hasOwn(PROGRAMS, aliased)) {
    return { kind: "app", target: PROGRAMS[aliased] };
  }
  return null;
}

/* ── shortcut chords, from OpenSky app/commands.js ─────────────────────── */

const aliasKeys: Record<string, string> = {
  control: "ctrl",
  ctl: "ctrl",
  cmd: "primary",
  command: "primary",
  win: "meta",
  windows: "meta",
  super: "meta",
  os: "meta",
  gui: "meta",
  option: "alt",
  opt: "alt",
  return: "enter",
  cr: "enter",
  esc: "escape",
  del: "delete",
  bs: "backspace",
  spacebar: "space",
  "space bar": "space",
  arrowup: "up",
  arrow_up: "up",
  "arrow up": "up",
  arrowdown: "down",
  arrow_down: "down",
  "arrow down": "down",
  arrowleft: "left",
  arrow_left: "left",
  "arrow left": "left",
  arrowright: "right",
  arrow_right: "right",
  "arrow right": "right",
  pgup: "pageup",
  page_up: "pageup",
  "page up": "pageup",
  prior: "pageup",
  pgdn: "pagedown",
  page_down: "pagedown",
  "page down": "pagedown",
  next: "pagedown",
  equal: "=",
  equals: "=",
  minus: "-",
  dash: "-",
  hyphen: "-",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  forwardslash: "/",
  bracketleft: "[",
  leftbracket: "[",
  bracketright: "]",
  rightbracket: "]",
};

const MODIFIERS = "(?:(?:primary|ctrl|alt|shift|meta)\\s*\\+\\s*){0,4}";
const KEY_NAME =
  "(?:[a-z0-9,./=\\[\\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown)";
const chordPattern = new RegExp("^" + MODIFIERS + KEY_NAME + "$", "i");

/** "Cmd+Shift+S", "command shift s" and "press primary+s" all become one chord. */
export function normalizeShortcut(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\+\s*/g, "+")
    .split("+")
    .map((part) => (Object.hasOwn(aliasKeys, part) ? aliasKeys[part] : part))
    .join("+");
}

/** Turns "primary shift n" (spoken, no plus) into "primary+shift+n". */
export function cleanChord(raw: string): string {
  let chord = normalizeShortcut(raw);
  if (!chord.includes("+") && chord.includes(" ")) {
    const words = chord.split(" ");
    const mods: string[] = [];
    while (mods.length < 4 && words.length > 1) {
      const first = normalizeShortcut(words[0]);
      if (!/^(primary|ctrl|alt|shift|meta)$/.test(first)) break;
      mods.push(first);
      words.shift();
    }
    chord = [...mods, normalizeShortcut(words.join(" "))].join("+");
  }
  return chord;
}

function chordToLantas(chord: string): { key: string; modifiers: string[] } | null {
  const parts = chord.split("+");
  if (!parts.length || !chordPattern.test(chord)) return null;
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1).map((part) => {
    if (part === "primary" || part === "meta") return "cmd";
    return part;
  });
  return { key, modifiers };
}

/* ── local command parser ──────────────────────────────────────────────── */

function cleanRequest(input: string): string {
  return input
    .trim()
    .replace(/^(?:hey,?\s+)?lantas,?\s+/i, "")
    .replace(/^(?:please,?\s+)?(?:can|could)\s+you\s+(?:please\s+)?/i, "")
    .replace(/^please,?\s+/i, "")
    .replace(/,?\s*please$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Removes place words that do not change the command: "on the device", "for me". */
function stripFillers(value: string): string {
  return value
    .replace(
      /^[\s,;]*(?:on|from)\s+(?:the|this|my|our)\s+(?:device|computer|mac|macbook|laptop|machine|system)\b[\s,;.]*/i,
      "",
    )
    .replace(
      /[\s,;]+(?:on|from)\s+(?:the|this|my|our)\s+(?:device|computer|mac|macbook|laptop|machine|system)\b[\s,;.]*/gi,
      " ",
    )
    .replace(/^[\s,;]*(?:for me|right now|please)\b[\s,;.]*/i, "")
    .replace(/[\s,;]+(?:please|right now|for me)\b[\s,;.]*$/i, "")
    .replace(/^[\s,;.]+/, "")
    .trim();
}

// Command verbs accept the typos people type in chat ("tpye dog", "creat a file").
const TYPE_CLAUSE =
  /^(?:type|tpye|tyep|tyoe|typpe|write|writ|wirte|enter|put)\s+(?:the\s+)?(?:text\s+)?([\s\S]+)$/i;
// Matches the clause plus the joiner that follows it, so the next clause can
// be read from the rest of the sentence.
const NEW_FILE_CLAUSE =
  /^(?:make|mkae|maek|create|craete|creat|start|open|add|get)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:blank\s+)?(?:untitled\s+)?(?:file|document|doc|note|text file|text document|textedit file)(?:\s*[,;]?\s*(?:and\s+then|then|and)\b)?[\s,;]*/i;
const SAVE_CLAUSE =
  /^(?:save|sav)(?:\s+it)?(?:\s+as\b)?(?:\s*[,;]?\s*(?:and\s+then|then|and)\b)?[\s,;]*/i;

/** Joins a known site name or domain into a full URL, or null when it is not one. */
function siteUrl(raw: string): string | null {
  const value = raw
    .trim()
    .replace(/^["“'`]+|["”'`]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:the\s+|website\s+|site\s+)/i, "")
    .replace(/\s+(?:website|site|page)$/i, "")
    .trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(value)) return `https://${value}`;
  const lower = value.toLowerCase();
  if (Object.hasOwn(SITES, lower)) return SITES[lower];
  return null;
}

/** Seconds from "30 seconds", "1 minute", "90s", or null. */
function secondsFrom(raw: string): number | null {
  const match = /(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|min|m)\b/i.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const seconds = /^m/i.test(match[2]) ? value * 60 : value;
  return Math.max(1, Math.min(3600, Math.round(seconds)));
}

/**
 * Reads one media clause for the video or audio in the page: "pause it",
 * "skip 30 seconds", "skip halfway", "mute", "next video", "volume up".
 * Returns null when the sentence is not a media command.
 */
export function parseMediaClause(raw: string): { name: MediaAction; seconds?: number } | null {
  const text = stripFillers(raw)
    .replace(/^[\s,;.]+/, "")
    .replace(/^(?:and\s+then|then|and)\b[\s,;]*/i, "")
    .replace(/[.!?]+$/, "")
    .trim()
    .toLowerCase();
  if (!text) return null;
  const seconds = secondsFrom(text);

  if (/\b(?:unmute)\b/.test(text)) return { name: "unmute" };
  if (/\b(?:mute)\b/.test(text)) return { name: "mute" };
  if (/\b(?:full\s*screen)\b/.test(text)) return { name: "fullscreen" };
  if (/\b(?:volume\s+up|louder|turn\s+(?:it|the\s+(?:volume|sound))\s+up|increase\s+(?:the\s+)?volume)\b/.test(text)) {
    return { name: "volume-up" };
  }
  if (/\b(?:volume\s+down|quieter|turn\s+(?:it|the\s+(?:volume|sound))\s+down|lower\s+(?:the\s+)?volume)\b/.test(text)) {
    return { name: "volume-down" };
  }
  if (/\b(?:speed\s+up|faster|play\s+(?:it\s+)?faster)\b/.test(text)) return { name: "speed-up" };
  if (/\b(?:slow\s+down|slower|play\s+(?:it\s+)?slower)\b/.test(text)) return { name: "speed-down" };
  if (
    /\b(?:skip|jump|go|move|seek)\b/.test(text) &&
    /(?:half[\s-]?way|\bmiddle\b|\bhalf\b|50%)/.test(text)
  ) {
    return { name: "seek-half" };
  }
  if (/\b(?:next)\s+(?:video|song|track|song|one|episode|clip)\b/.test(text) || /^(?:next|skip\s+(?:this|the)?\s*(?:video|song|track|one|clip))$/.test(text)) {
    return { name: "next" };
  }
  if (
    /\b(?:previous|last)\s+(?:video|song|track|episode|clip)\b/.test(text) ||
    /^(?:previous|go\s+back\s+a\s+(?:video|song|track))$/.test(text)
  ) {
    return { name: "previous" };
  }
  // A skip with no length uses the default jump (10 s for mediaScript).
  if (
    /^(?:(?:skip|jump|seek|go|move)\s+)?(?:ahead|forward|forwards)$/.test(text) ||
    /^(?:fast[\s-]?forward|skip\s+ahead|skip\s+forward)$/.test(text) ||
    (seconds === null && /\bskip\s+(?:ahead|forward|forwards)\b/.test(text))
  ) {
    return { name: "seek-forward" };
  }
  if (
    /^(?:(?:skip|jump|go|seek|move)\s+)?(?:back|backward|backwards)$/.test(text) ||
    /^(?:rewind|skip\s+back|skip\s+backward)$/.test(text) ||
    (seconds === null && /\bskip\s+(?:back|backward|backwards)\b/.test(text))
  ) {
    return { name: "seek-back" };
  }
  if (seconds !== null && /\b(?:back|backward|backwards|rewind|behind|return)\b/.test(text)) {
    return { name: "seek-back", seconds };
  }
  if (
    seconds !== null &&
    /\b(?:skip|jump|forward|forwards|fast|seek|advance|move|go)\b/.test(text)
  ) {
    return { name: "seek-forward", seconds };
  }
  if (/^(?:pause|stop|freeze|hold\s+on)\b/.test(text) || /^pause\s+(?:it|the\s+(?:video|song|music|movie|clip))\b/.test(text)) {
    return { name: "pause" };
  }
  if (/^(?:play|resume|unpause|continue)\b/.test(text) || /^play\s+(?:it|the\s+(?:video|song|music|movie|clip))\b/.test(text)) {
    return { name: "play" };
  }
  return null;
}

/** One or more media clauses joined by "and", "then" or commas. */
function parseMediaChain(raw: string): { name: MediaAction; seconds?: number }[] | null {
  const parts = raw
    .split(/\s*(?:[,;]|\band\s+then\b|\bthen\b|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const out: { name: MediaAction; seconds?: number }[] = [];
  for (const part of parts) {
    const parsed = parseMediaClause(part);
    if (!parsed) return null;
    out.push(parsed);
  }
  return out;
}

/** Only a media command, starting with a media verb (not "open youtube and pause"). */
function mediaOnly(text: string): { name: MediaAction; seconds?: number }[] | null {
  if (!/^(?:pause|play|resume|unpause|continue|stop|mute|unmute|full\s*screen|next|previous|skip|jump|go\s+back|rewind|volume|louder|quieter|turn\s+(?:it|the\s+(?:volume|sound))|faster|slower|speed|seek|fast[\s-]?forward)\b/i.test(text)) {
    return null;
  }
  return parseMediaChain(text);
}

/** Turns loose words the model wrote in a media step into a known action. */
export function normalizeMediaName(raw: string): MediaAction | null {
  const value = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const names: MediaAction[] = [
    "play", "pause", "toggle", "seek-forward", "seek-back", "seek-half",
    "mute", "unmute", "fullscreen", "next", "previous", "volume-up",
    "volume-down", "speed-up", "speed-down",
  ];
  if ((names as string[]).includes(value)) return value as MediaAction;
  const aliases: Record<string, MediaAction> = {
    "skip-forward": "seek-forward",
    "skip-ahead": "seek-forward",
    forward: "seek-forward",
    "fast-forward": "seek-forward",
    "jump-forward": "seek-forward",
    rewind: "seek-back",
    back: "seek-back",
    "skip-back": "seek-back",
    backward: "seek-back",
    halfway: "seek-half",
    "skip-halfway": "seek-half",
    "half-way": "seek-half",
    middle: "seek-half",
    "seek-middle": "seek-half",
    "full-screen": "fullscreen",
    louder: "volume-up",
    quieter: "volume-down",
    faster: "speed-up",
    slower: "speed-down",
    resume: "play",
    unpause: "play",
    stop: "pause",
  };
  if (aliases[value]) return aliases[value];
  const parsed = parseMediaClause(raw);
  return parsed?.name ?? null;
}

/** One small script for the page's main video element. */
export function mediaScript(name: MediaAction, seconds?: number): string {
  const secs = Math.max(1, Math.min(3600, Math.round(seconds ?? 10)));
  return [
    "(function(){",
    "var a=" + JSON.stringify(name) + ";var n=" + secs + ";",
    "var v=Array.from(document.querySelectorAll('video')).sort(function(x,y){return (y.currentTime*y.duration||0)-(x.currentTime*x.duration||0)})[0];",
    "if(a==='next'){var nb=document.querySelector('.ytp-next-button,button[aria-label*=\"Next\" i]');if(nb){nb.click();return 'next';}}",
    "if(a==='previous'){var pb=document.querySelector('.ytp-prev-button,button[aria-label*=\"Previous\" i]');if(pb){pb.click();return 'previous';}}",
    "if(!v){return 'no-video';}",
    "if(a==='pause'){v.pause();return v.paused?'paused':'failed';}",
    "if(a==='play'){v.play();return 'playing';}",
    "if(a==='toggle'){if(v.paused){v.play();return 'playing';}v.pause();return 'paused';}",
    "if(a==='seek-forward'){v.currentTime=Math.min(v.duration||1e9,v.currentTime+n);return 'at '+Math.round(v.currentTime)+'s';}",
    "if(a==='seek-back'){v.currentTime=Math.max(0,v.currentTime-n);return 'at '+Math.round(v.currentTime)+'s';}",
    "if(a==='seek-half'){if(!v.duration||!isFinite(v.duration)){return 'no-duration';}v.currentTime=v.duration/2;return 'at '+Math.round(v.currentTime)+'s';}",
    "if(a==='mute'){v.muted=true;return 'muted';}",
    "if(a==='unmute'){v.muted=false;return 'unmuted';}",
    "if(a==='fullscreen'){if(v.requestFullscreen){v.requestFullscreen();}else{var fb=document.querySelector('.ytp-fullscreen-button');if(fb)fb.click();}return 'fullscreen';}",
    "if(a==='volume-up'){v.volume=Math.min(1,v.volume+0.1);return 'volume '+Math.round(v.volume*100);}",
    "if(a==='volume-down'){v.volume=Math.max(0,v.volume-0.1);return 'volume '+Math.round(v.volume*100);}",
    "if(a==='speed-up'){v.playbackRate=Math.min(4,v.playbackRate+0.25);return 'speed '+v.playbackRate;}",
    "if(a==='speed-down'){v.playbackRate=Math.max(0.25,v.playbackRate-0.25);return 'speed '+v.playbackRate;}",
    "return 'unknown-action';",
    "})()",
  ].join(" ");
}

/** Reads a calculator expression from "calculate 23*45" or "2+2". */
function calculatorExpression(raw: string): string | null {
  let text = raw
    .trim()
    .replace(/^(?:calculate|compute|work\s+out|solve|do(?:\s+the\s+math)?|type|enter|what\s+is)\s+/i, "")
    .replace(/\s+(?:on|in|with)\s+(?:the\s+)?(?:calculator|it)\b[\s.!?]*$/i, "")
    .replace(/^["“']|[.!?"”']+$/g, "")
    .trim();
  if (!text) return null;
  text = text
    .replace(/\bplus\b/gi, "+")
    .replace(/\bminus\b/gi, "-")
    .replace(/\btimes\b|\bmultiplied\s+by\b|\bmultiply\b/gi, "*")
    .replace(/\bdivided\s+by\b|\bdivide\b/gi, "/")
    .replace(/\bto\s+the\s+power\s+of\b|\bpower\b/gi, "^")
    .replace(/\bpercent\s+of\b/gi, "%")
    .replace(/[×xX]/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/\s+/g, "");
  if (!/\d/.test(text) || !/[+\-*/%^]/.test(text)) return null;
  if (!/^[0-9+\-*/%^().]+$/.test(text)) return null;
  return text.slice(0, 120);
}

/** "type dog on it" types "dog": place words after the text point at the file. */
function cleanTypedText(raw: string): string {
  let text = raw.trim();
  if (text.length >= 2 && /^["“'].*["”']$/.test(text)) text = text.slice(1, -1).trim();
  return text
    .replace(
      /\s+(?:on|in|into|inside|onto|to)\s+(?:it|that|this|there|the\s+(?:file|document|doc|note|text\s*file|textedit))\b[\s.!?]*$/i,
      "",
    )
    .replace(/\s+(?:there|here)\b[\s.!?]*$/i, "")
    .trim();
}

/**
 * Parses a whole request into steps. Returns null when any part is not a
 * known command, so the request goes to the model instead.
 */
export function parseLocalDesktop(input: string): DesktopStep[] | null {
  const text = cleanRequest(input);
  if (!text) return null;

  // "pause it", "skip halfway", "mute": media control for the browser tab in front.
  const onlyMedia = mediaOnly(text);
  if (onlyMedia) return onlyMedia.map((media) => ({ action: "media", ...media }) as DesktopStep);

  // "type ..." alone is not a local command in the chat: the user is typing
  // in Lantas, so the text would land in Lantas itself. It is only valid
  // after an app has been opened (or in the desktop tool).
  const open = /^open\s+(?:up\s+)?(?:(?:the|my)\s+)?(.+?)(?:\s+(?:app|application|folder))?$/i.exec(text);
  if (!open) return null;
  const [head, restRaw] = splitAfterApp(open[1]);
  // "open calculator app and …": the optional word "app" can land in the rest.
  const rest = stripFillers(restRaw).replace(/^(?:app|application)\b[\s,;]*(?:and\s+then|then|and)?[\s,;]*/i, "").trim();

  // "open youtube in chrome and pause it": a site in a named browser.
  const inBrowser = /^(.+?)\s+in\s+(google\s+chrome|chrome|safari|microsoft\s+edge|edge)$/i.exec(head.trim());
  if (inBrowser) {
    const url = siteUrl(inBrowser[1]);
    if (!url) return null;
    const browser = /chrome/i.test(inBrowser[2])
      ? "Google Chrome"
      : /edge/i.test(inBrowser[2])
        ? "Microsoft Edge"
        : "Safari";
    const steps: DesktopStep[] = [
      { action: "open_url", url, app: browser },
      { action: "wait", ms: 900 },
    ];
    if (rest) {
      const tail = parseBrowserTail(rest, browser);
      if (!tail) return null;
      steps.push(...tail);
    }
    return steps;
  }

  const resolved = resolveOpenTarget(head);
  // "open youtube" or "open github.com": known sites go to the default browser.
  const site = resolved ? null : siteUrl(head);
  if (site) {
    const steps: DesktopStep[] = [
      { action: "open_url", url: site },
      { action: "wait", ms: 1100 },
    ];
    if (rest) {
      const tail = parseBrowserTail(rest, "");
      if (!tail) return null;
      steps.push(...tail);
    }
    return steps;
  }
  if (!resolved) return null;

  const steps: DesktopStep[] = [{ action: "open", text: resolved.target }];
  if (!rest) return steps;
  if (resolved.kind === "folder") return null;
  const isCalculator = resolved.target === "Calculator";

  let pending = rest;
  let guard = 0;
  while (pending && guard++ < 8) {
    pending = stripFillers(pending)
      .replace(/^[\s,;.]+/, "")
      .replace(/^(?:and\s+then|then|and)\b[\s,;]*/i, "")
      .trim();
    if (!pending) break;
    // Calculator: "calculate 23*45", "do 2+2", "type 12+3".
    if (isCalculator) {
      const expression = calculatorExpression(pending);
      if (expression) {
        steps.push({ action: "wait", ms: 500 });
        steps.push({ action: "type", text: expression });
        steps.push({ action: "press", text: "return" });
        pending = "";
        break;
      }
    }
    // "open chrome and go to youtube": navigation inside the opened browser.
    if (/safari|chrome|edge/i.test(resolved.target)) {
      const nav = /^(?:go\s+to|navigate\s+to|open|visit|search(?:\s+for)?|google)\s+([\s\S]+)$/i.exec(pending);
      if (nav) {
        const isSearch = /^(?:search|google)\b/i.test(pending);
        const target = nav[1]
          .replace(/\s+(?:in|on)\s+(?:it|the\s+browser|chrome|safari|edge)\b.*$/i, "")
          .replace(/[.!?]+$/, "")
          .trim();
        const url = isSearch
          ? `https://www.google.com/search?q=${encodeURIComponent(target)}`
          : siteUrl(target);
        if (url) {
          steps.push({ action: "open_url", url, app: resolved.target });
          steps.push({ action: "wait", ms: 900 });
          // The rest of the sentence may still be media control.
          pending = "";
          break;
        }
      }
    }
    // "pause it", "skip 30 seconds": media on the video in the app just opened.
    const media = parseMediaChain(pending);
    if (media) {
      const app = /safari|chrome|edge/i.test(resolved.target) ? resolved.target : undefined;
      for (const entry of media) {
        steps.push({ action: "media", ...entry, ...(app ? { app } : {}) });
      }
      pending = "";
      break;
    }
    // A type/write clause takes the whole rest of the sentence as its text.
    const typed = TYPE_CLAUSE.exec(pending);
    if (typed) {
      const value = cleanTypedText(typed[1]);
      if (value) {
        steps.push({ action: "type", text: value });
        pending = "";
        break;
      }
    }
    const newFile = NEW_FILE_CLAUSE.exec(pending);
    if (newFile) {
      steps.push({ action: "press", text: "primary+n" });
      steps.push({ action: "wait", ms: 450 });
      pending = pending.slice(newFile[0].length);
      continue;
    }
    const saved = SAVE_CLAUSE.exec(pending);
    if (saved) {
      steps.push({ action: "press", text: "primary+s" });
      pending = pending.slice(saved[0].length);
      if (!pending) break;
      // After Save, only typing a file name makes sense; anything else is
      // left to the model.
      const name = TYPE_CLAUSE.exec(pending);
      if (name && name[1].trim()) {
        steps.push({ action: "wait", ms: 450 });
        steps.push({ action: "type", text: name[1].trim() });
        pending = "";
        break;
      }
      return null;
    }
    return null;
  }
  return steps;
}

/** Media and navigation clauses that follow "open youtube in chrome". */
function parseBrowserTail(rest: string, app: string): DesktopStep[] | null {
  const steps: DesktopStep[] = [];
  let pending = rest;
  let guard = 0;
  while (pending && guard++ < 4) {
    pending = stripFillers(pending)
      .replace(/^[\s,;.]+/, "")
      .replace(/^(?:and\s+then|then|and)\b[\s,;]*/i, "")
      .trim();
    if (!pending) break;
    const media = parseMediaChain(pending);
    if (media) {
      for (const entry of media) {
        steps.push({ action: "media", ...entry, ...(app ? { app } : {}) });
      }
      pending = "";
      break;
    }
    const nav = /^(?:go\s+to|navigate\s+to|open|visit|search(?:\s+for)?|google)\s+([\s\S]+)$/i.exec(pending);
    if (nav) {
      const isSearch = /^(?:search|google)\b/i.test(pending);
      const target = nav[1]
        .replace(/\s+(?:in|on)\s+(?:it|the\s+browser|chrome|safari|edge)\b.*$/i, "")
        .replace(/[.!?]+$/, "")
        .trim();
      const url = isSearch
        ? `https://www.google.com/search?q=${encodeURIComponent(target)}`
        : siteUrl(target);
      if (!url) return null;
      steps.push({ action: "open_url", url, ...(app ? { app } : {}) });
      steps.push({ action: "wait", ms: 900 });
      pending = "";
      break;
    }
    return null;
  }
  return steps.length ? steps : null;
}

/** Splits "textedit and make a new file" into the app name and the rest. */
function splitAfterApp(raw: string): [string, string] {
  const value = raw.trim();
  // Longest known name first, so "text editor" wins over "text".
  const names = [
    ...Object.keys(PROGRAMS),
    ...Object.keys(ALIASES),
    ...Object.keys(FOLDERS),
    "text editer",
    "texteditor",
  ].sort((a, b) => b.length - a.length);
  const lower = value.toLowerCase();
  for (const name of names) {
    if (!lower.startsWith(name)) continue;
    const cut = value.slice(name.length);
    if (cut && !/^[\s,;]/.test(cut)) continue;
    return [value.slice(0, name.length), cut];
  }
  const match = /^(.+?)(?:\s*[,;]\s*|\s+(?:and\s+then|then|and)\s+)([\s\S]+)$/i.exec(value);
  if (match) return [match[1], match[2]];
  return [value, ""];
}

/* ── step validation, from OpenSky app/commands.js ─────────────────────── */

export const MAX_DESKTOP_STEPS = 8;

export function normalizeSteps(raw: unknown): { steps: DesktopStep[] } | { error: string } {
  const list = Array.isArray(raw) ? raw : null;
  if (!list || !list.length || list.length > MAX_DESKTOP_STEPS) {
    return { error: `Expected 1–${MAX_DESKTOP_STEPS} actions in "steps".` };
  }
  const steps: DesktopStep[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") return { error: "Each step must be an object." };
    const step = item as Record<string, unknown>;
    let action = String(step.action ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (action === "launch_app" || action === "open_app" || action === "launch") action = "open";
    if (action === "hotkey" || action === "press_key" || action === "key") action = "press";
    if (action === "type_text" || action === "write") action = "type";
    if (action === "doubleclick") action = "double_click";
    if (action === "rightclick") action = "right_click";
    if (action === "drag_drop" || action === "drag_to" || action === "drag_and_drop") action = "drag";
    if (action === "press_hold" || action === "long_press" || action === "click_hold" || action === "mouse_hold") action = "hold";
    const x = step.x === undefined ? undefined : Number(step.x);
    const y = step.y === undefined ? undefined : Number(step.y);
    const positionOk = (a?: number, b?: number) =>
      a !== undefined && b !== undefined && Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a <= 1000 && b >= 0 && b <= 1000;

    if (action === "wait") {
      const ms = step.ms === undefined ? 400 : Number(step.ms);
      if (!Number.isFinite(ms) || ms < 0) return { error: "wait takes ms from 0 to 8000." };
      steps.push({ action: "wait", ms: Math.min(8000, Math.round(ms)) });
      continue;
    }
    if (action === "open") {
      const text = String(step.text ?? step.app ?? step.name ?? step.path ?? "").trim();
      if (!text) return { error: 'open needs text, for example {"action":"open","text":"TextEdit"}.' };
      if (text.length > 5000) return { error: "open text is too long." };
      steps.push({ action: "open", text });
      continue;
    }
    if (action === "open_url" || action === "url" || action === "navigate") {
      const rawUrl = String(step.url ?? step.text ?? step.href ?? "").trim();
      if (!rawUrl) {
        return { error: 'open_url needs url, for example {"action":"open_url","url":"https://www.youtube.com"}.' };
      }
      const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl.replace(/^\/+/, "")}`;
      if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 2000) return { error: "open_url needs a valid http or https URL." };
      const app = step.app === undefined ? undefined : String(step.app).trim();
      steps.push({ action: "open_url", url, ...(app ? { app } : {}) });
      continue;
    }
    if (action === "media" || action === "player" || action === "video") {
      const rawName = String(step.name ?? step.text ?? step.do ?? step.command ?? step.control ?? "").trim();
      const name = normalizeMediaName(rawName);
      if (!name) {
        return {
          error: `Unsupported media action "${rawName}". Use play, pause, toggle, seek-forward, seek-back, seek-half, mute, unmute, fullscreen, next, previous, volume-up, volume-down, speed-up or speed-down.`,
        };
      }
      const rawSeconds = step.seconds === undefined ? undefined : Number(step.seconds);
      const seconds =
        rawSeconds !== undefined && Number.isFinite(rawSeconds)
          ? Math.max(1, Math.min(3600, Math.round(rawSeconds)))
          : undefined;
      const app = step.app === undefined ? undefined : String(step.app).trim();
      steps.push({
        action: "media",
        name,
        ...(seconds !== undefined ? { seconds } : {}),
        ...(app ? { app } : {}),
      });
      continue;
    }
    if (action === "press") {
      const rawChord = String(step.text ?? step.key ?? step.keys ?? "").trim();
      const chord = cleanChord(rawChord);
      if (!chord || !chordPattern.test(chord)) {
        return {
          error: `Unsupported shortcut "${rawChord}". Use one key or a chord such as primary+n, primary+s, return, escape or shift+primary+t.`,
        };
      }
      steps.push({ action: "press", text: chord });
      continue;
    }
    if (action === "type") {
      const text = String(step.text ?? step.value ?? "");
      if (!text) return { error: "type needs text." };
      if (text.length > 5000) return { error: "type text is too long, limit is 5000 characters." };
      steps.push({ action: "type", text });
      continue;
    }
    if (action === "click" || action === "double_click" || action === "right_click") {
      if (x !== undefined || y !== undefined) {
        if (!positionOk(x, y)) return { error: "x and y must both be 0–1000." };
        steps.push({ action, x, y });
      } else steps.push({ action });
      continue;
    }
    if (action === "drag") {
      // End point: toX/toY, or to: {x, y}, or to: [x, y]. Start: x/y, or the
      // current pointer position when x and y are left out.
      const dest = step.to && typeof step.to === "object" ? (step.to as Record<string, unknown>) : {};
      const pair = Array.isArray(step.to) ? (step.to as unknown[]) : [];
      const toX = Number(step.toX ?? step.to_x ?? step.endX ?? step.end_x ?? dest.x ?? pair[0]);
      const toY = Number(step.toY ?? step.to_y ?? step.endY ?? step.end_y ?? dest.y ?? pair[1]);
      if (!Number.isFinite(toX) || !Number.isFinite(toY) || toX < 0 || toX > 1000 || toY < 0 || toY > 1000) {
        return { error: "drag needs toX and toY from 0 to 1000 (or to: {x, y}), with optional x and y for the start." };
      }
      if ((x === undefined) !== (y === undefined)) return { error: "drag start x and y must both be given, or both left out." };
      if (x !== undefined && !positionOk(x, y)) return { error: "x and y must both be 0–1000." };
      const rawMs = step.ms === undefined && step.duration === undefined ? 600 : Number(step.ms ?? step.duration);
      const ms = Number.isFinite(rawMs) ? Math.max(80, Math.min(10_000, Math.round(rawMs))) : 600;
      const button = String(step.button ?? "left").toLowerCase() === "right" ? "right" as const : "left" as const;
      steps.push({
        action: "drag",
        ...(x !== undefined ? { x: x as number, y: y as number } : {}),
        toX, toY, ms, button,
      });
      continue;
    }
    if (action === "hold") {
      if ((x === undefined) !== (y === undefined)) return { error: "hold x and y must both be given, or both left out." };
      if (x !== undefined && !positionOk(x, y)) return { error: "x and y must both be 0–1000." };
      const rawMs = step.ms === undefined && step.duration === undefined ? 800 : Number(step.ms ?? step.duration);
      const ms = Number.isFinite(rawMs) ? Math.max(50, Math.min(8000, Math.round(rawMs))) : 800;
      const button = String(step.button ?? "left").toLowerCase() === "right" ? "right" as const : "left" as const;
      steps.push({
        action: "hold",
        ...(x !== undefined ? { x: x as number, y: y as number } : {}),
        ms, button,
      });
      continue;
    }
    if (action === "scroll") {
      const dy = Number(step.dy ?? step.amount ?? 0);
      if (!Number.isFinite(dy) || Math.abs(dy) > 3000) return { error: "scroll takes dy from -3000 to 3000." };
      steps.push({ action: "scroll", dy: Math.round(dy) });
      continue;
    }
    if (action === "move") {
      if (!positionOk(x, y)) return { error: "move needs x and y from 0 to 1000." };
      steps.push({ action: "move", x: x as number, y: y as number });
      continue;
    }
    return { error: `Unsupported action "${action}". Use open, open_url, media, press, type, click, double_click, right_click, drag, hold, scroll, move or wait.` };
  }
  // Keep the model's declared effect on the matching step (OpenSky
  // `commands.js`). Each item makes exactly one step, so the indexes line up.
  // Sky validates the value itself; other callers never send one.
  list.forEach((item, index) => {
    const rawEffect = (item as Record<string, unknown>)?.effect;
    if (typeof rawEffect === "string" && rawEffect.trim()) {
      steps[index].effect = rawEffect.trim().toLowerCase();
    }
  });
  return { steps };
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function sameAppName(a: string, b: string): boolean {
  const clean = (value: string) => value.trim().toLowerCase().replace(/\.app$/, "");
  const left = clean(a);
  const right = clean(b);
  return Boolean(left && right && (left === right || left.includes(right) || right.includes(left)));
}

/**
 * Waits until the opened app is in front and has drawn its first window.
 * Pressing Cmd+N 450 ms after `open` fired before TextEdit was ready, so the
 * shortcut landed on Lantas and no file was made. When the accessibility
 * read is not available, a fixed wait gives the app time to launch.
 */
async function settleOpenedApp(app: string, timeoutMs = 7000): Promise<void> {
  const started = Date.now();
  let sawFront = false;
  await delay(240);
  while (Date.now() - started < timeoutMs) {
    try {
      const tree = await readScreenTree();
      if (sameAppName(tree.app, app)) {
        sawFront = true;
        break;
      }
    } catch {
      break;
    }
    await delay(220);
  }
  const target = sawFront ? 650 : 1800;
  const elapsed = Date.now() - started;
  if (elapsed < target) await delay(target - elapsed);
}

/** 0–1000 on each axis to display points, like OpenSky's desktop tool. */
async function pointAt(x: number | undefined, y: number | undefined): Promise<{ x: number; y: number }> {
  if (x !== undefined && y !== undefined) {
    const info = await screenInfo();
    return { x: info.x + (x / 1000) * info.width, y: info.y + (y / 1000) * info.height };
  }
  const pointer = await screenPointer();
  if (pointer) return pointer;
  throw new Error("No pointer position. Give x and y from 0 to 1000.");
}

export interface DesktopOptions {
  /** Same meaning as the screen tool mode. */
  mode: "control" | "input" | "read" | "files";
  /**
   * Co-exist mode: drive the app without taking focus or moving the user's
   * pointer. Apps open behind the user's window and keys are posted to the
   * app's own process.
   */
  background?: boolean;
  /** App to drive in background mode when no open step names one. */
  app?: string;
}

/** Keys that work on most web players when the page blocks scripts. */
function mediaFallbackKeys(name: MediaAction, seconds?: number): string[] | null {
  switch (name) {
    case "pause":
    case "play":
    case "toggle":
      return ["space"];
    case "mute":
    case "unmute":
      return ["m"];
    case "fullscreen":
      return ["f"];
    case "seek-forward":
    case "seek-back": {
      const count = Math.max(1, Math.min(24, Math.round((seconds ?? 10) / 5)));
      const key = name === "seek-forward" ? "right" : "left";
      return Array.from({ length: count }, () => key);
    }
    case "next":
      return ["shift+n"];
    case "previous":
      return ["shift+p"];
    case "volume-up":
      return ["up"];
    case "volume-down":
      return ["down"];
    default:
      return null;
  }
}

/** Shows the agent's own overlay pointer at the user's cursor position. */
async function markStep(label: string, down = false): Promise<void> {
  try {
    const point = await screenPointer();
    if (point) await showScreenCursor(point, { label, down });
  } catch {
    /* The preview pointer is optional; never fail a step for it. */
  }
}

/**
 * Runs validated steps directly. Input steps need Computer control; opening
 * an app or folder only needs the desktop app.
 */
export async function runDesktopSteps(
  steps: DesktopStep[],
  options: DesktopOptions,
): Promise<DesktopResult> {
  const inputAction = (step: DesktopStep) =>
    step.action !== "open" && step.action !== "wait" && step.action !== "open_url" && step.action !== "media";
  const needsInput = steps.some(inputAction);
  if (needsInput && options.mode !== "control" && options.mode !== "input") {
    return {
      ok: false,
      summary: "Computer control is off",
      content:
        "Computer control is off, so Lantas cannot press keys, type, click or scroll. Open Settings › Permissions and turn Computer control on. Opening apps and files still works.",
      resource: "desktop",
    };
  }
  const lines: string[] = [];
  const started = Date.now();
  // After a click the pointer owns the focus; do not pull the opened app back.
  let pointerActive = false;
  const background = options.background === true;
  let targetApp = (options.app ?? "").trim();
  let browserApp = /safari|chrome|edge/i.test(targetApp) ? targetApp : "";
  const trackApp = (name: string) => {
    if (!name) return;
    targetApp = name;
    if (/safari|chrome|edge/i.test(name)) browserApp = name;
  };
  for (const step of steps) {
    if (step.action === "open") {
      const resolved = resolveOpenTarget(step.text);
      if (resolved?.kind === "app") {
        if (background) {
          // Co-exist mode: launch behind the user's window and keep their focus.
          await openScreenTargetBackground(resolved.target);
          rememberScreenApp(resolved.target);
          trackApp(resolved.target);
          await delay(900);
          lines.push(`Opened ${resolved.target} in the background.`);
          continue;
        }
        await openScreenTarget("", { app: resolved.target });
        rememberScreenApp(resolved.target);
        await settleOpenedApp(resolved.target);
        // The settle poll reads the front app; keep the opened app as the
        // target so the keys below go there even after a slow launch.
        rememberScreenApp(resolved.target);
        trackApp(resolved.target);
        lines.push(`Opened ${resolved.target}.`);
        continue;
      }
      if (resolved?.kind === "folder") {
        const path = await newPath(resolved.target.startsWith("/") ? resolved.target : `~/${resolved.target}`);
        await openScreenTarget(path);
        rememberScreenApp("");
        await delay(250);
        lines.push(`Opened ${resolved.target} in Finder.`);
        continue;
      }
      // A path or arbitrary app name: let the native opener resolve it.
      const raw = step.text;
      if (raw.startsWith("/") || raw.startsWith("~") || raw.startsWith(".")) {
        const path = await newPath(raw);
        await openScreenTarget(path);
        rememberScreenApp("");
        await delay(250);
        lines.push(`Opened ${path}.`);
      } else {
        if (background) {
          await openScreenTargetBackground(raw);
          rememberScreenApp(raw);
          trackApp(raw);
          await delay(900);
          lines.push(`Opened ${raw} in the background.`);
          continue;
        }
        await openScreenTarget("", { app: raw });
        rememberScreenApp(raw);
        await settleOpenedApp(raw);
        rememberScreenApp(raw);
        trackApp(raw);
        lines.push(`Opened ${raw}.`);
      }
      pointerActive = false;
      continue;
    }
    if (step.action === "open_url") {
      const app = (step.app ?? "").trim();
      let opened: boolean;
      if (/chrome/i.test(app)) {
        opened = await openExternal(step.url, "chrome");
      } else if (app) {
        // Safari, Edge and other named browsers open through the native opener,
        // which resolves the app bundle and passes the URL to it.
        await openScreenTarget(step.url, { app });
        opened = true;
      } else {
        opened = await openExternal(step.url);
      }
      if (!opened) throw new Error(`Could not open ${step.url} in a browser.`);
      if (app) {
        rememberScreenApp(app);
        trackApp(app);
      }
      pointerActive = false;
      lines.push(`Opened ${step.url}${app ? ` in ${app}` : ""}.`);
      continue;
    }
    if (step.action === "media") {
      const app = (step.app ?? browserApp).trim();
      try {
        const answer = await browserJs(mediaScript(step.name, step.seconds), app || undefined);
        if (answer === "no-video") {
          throw new Error("No video was found in the active browser tab.");
        }
        if (answer === "unknown-action" || answer === "failed" || answer === "no-duration") {
          throw new Error(`The page did not accept media action ${step.name}.`);
        }
        lines.push(
          `Media ${step.name}${step.seconds ? ` ${step.seconds}s` : ""}: ${answer || "done"}.`,
        );
      } catch (error) {
        // Pages that block page scripts still listen to their player keys.
        const keys = mediaFallbackKeys(step.name, step.seconds);
        if (!keys) throw error;
        if (!background) await ensureScreenTargetApp();
        await markStep(step.name);
        for (const chord of keys) {
          const parsed = chordToLantas(chord);
          if (!parsed) continue;
          await pressScreenKey(parsed.key, parsed.modifiers);
          await delay(130);
        }
        lines.push(
          `Media ${step.name}${step.seconds ? ` ${step.seconds}s` : ""}: sent ${keys.length > 3 ? `${keys.length} arrow keys` : keys.join(", ")}.`,
        );
      }
      await delay(160);
      continue;
    }
    if (step.action === "wait") {
      await delay(step.ms ?? 400);
      lines.push(`Waited ${step.ms ?? 400} ms.`);
      continue;
    }
    if (step.action === "press") {
      const parsed = chordToLantas(step.text);
      if (!parsed) throw new Error(`Unsupported shortcut "${step.text}".`);
      if (background) {
        const target = targetApp || (await readScreenTree()).app;
        await backgroundKey(target, parsed.key, parsed.modifiers);
        await delay(110);
        lines.push(`Pressed ${step.text.replace(/primary/g, "cmd")} in ${target} in the background.`);
        continue;
      }
      if (!pointerActive) await ensureScreenTargetApp();
      await markStep(`Key ${step.text.replace(/primary/g, "cmd")}`);
      await pressScreenKey(parsed.key, parsed.modifiers);
      await delay(140);
      lines.push(`Pressed ${step.text.replace(/primary/g, "cmd")}.`);
      continue;
    }
    if (step.action === "type") {
      if (background) {
        const target = targetApp || (await readScreenTree()).app;
        await backgroundType(target, step.text);
        await delay(200);
        lines.push(`Typed ${step.text.length} character${step.text.length === 1 ? "" : "s"} into ${target} in the background: “${step.text.slice(0, 80)}${step.text.length > 80 ? "…" : ""}”.`);
        continue;
      }
      if (!pointerActive) await ensureScreenTargetApp();
      await markStep("Typing");
      await typeScreenText(step.text);
      await delay(220);
      lines.push(`Typed ${step.text.length} character${step.text.length === 1 ? "" : "s"}: “${step.text.slice(0, 80)}${step.text.length > 80 ? "…" : ""}”.`);
      continue;
    }
    if (step.action === "click" || step.action === "double_click" || step.action === "right_click") {
      pointerActive = true;
      const point = await pointAt(step.x, step.y);
      const button = step.action === "right_click" ? "right" : "left";
      const count = step.action === "double_click" ? 2 : 1;
      if (background) {
        const target = targetApp || (await readScreenTree()).app;
        await showScreenCursor(point, { label: "Click", down: true });
        await backgroundClick(target, point.x, point.y);
        await delay(180);
        lines.push(`Pressed the control at ${Math.round(point.x)},${Math.round(point.y)} in ${target} in the background.`);
        continue;
      }
      // Show Lantas's own pointer where the click lands before it happens.
      await showScreenCursor(point, { label: "Click", down: true });
      await moveScreenPointer(point.x, point.y);
      await clickScreen(point.x, point.y, button, count);
      await delay(260);
      lines.push(`${step.action === "double_click" ? "Double-clicked" : step.action === "right_click" ? "Right-clicked" : "Clicked"} at ${Math.round(point.x)},${Math.round(point.y)}.`);
      continue;
    }
    if (step.action === "scroll") {
      // OpenSky scroll dy is in wheel steps; the Mac driver clamps to ±40.
      await markStep("Scroll");
      await scrollScreen(0, step.dy / 10);
      await delay(200);
      lines.push(`Scrolled ${step.dy < 0 ? "up" : "down"}.`);
      continue;
    }
    if (step.action === "drag") {
      pointerActive = true;
      if (background) throw new Error("drag needs the real pointer. Run it without background mode.");
      const from = await pointAt(step.x, step.y);
      const to = await pointAt(step.toX, step.toY);
      const button = step.button ?? "left";
      const ms = Math.max(80, Math.min(10_000, step.ms ?? 600));
      await moveScreenPointer(from.x, from.y);
      await showScreenCursor(from, { label: "Drag", down: true, hold: true });
      await delay(90);
      await holdScreenMouse(button);
      try {
        // Press, then move along an eased path to the drop point so the drag
        // can be seen and is slow enough for the target app to accept it. Each
        // frame moves straight there: the gliding animation is for single
        // moves, and using it per frame made a 600 ms drag take many seconds.
        const frames = Math.max(8, Math.min(90, Math.round(ms / 16)));
        const startedAt = Date.now();
        for (let frame = 1; frame <= frames; frame += 1) {
          const t = frame / frames;
          const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          const px = from.x + (to.x - from.x) * eased;
          const py = from.y + (to.y - from.y) * eased;
          await moveScreenPointerFast(px, py);
          if (frame % 3 === 0 || frame === frames) {
            await showScreenCursor({ x: px, y: py }, { label: "Drag", down: true, hold: true });
          }
          const wait = startedAt + (ms * frame) / frames - Date.now();
          if (wait > 0) await delay(wait);
        }
        await showScreenCursor(to, { label: "Drop", down: true, hold: true });
      } finally {
        // Always let go, even when the move failed, so the mouse is never stuck down.
        await releaseScreenMouse().catch(() => undefined);
      }
      await delay(180);
      lines.push(`Dragged the ${button} mouse button from ${Math.round(from.x)},${Math.round(from.y)} to ${Math.round(to.x)},${Math.round(to.y)} over ${ms} ms.`);
      continue;
    }
    if (step.action === "hold") {
      pointerActive = true;
      if (background) throw new Error("hold needs the real pointer. Run it without background mode.");
      const point = await pointAt(step.x, step.y);
      const button = step.button ?? "left";
      const ms = Math.max(50, Math.min(8000, step.ms ?? 800));
      await moveScreenPointer(point.x, point.y);
      await showScreenCursor(point, { label: "Hold", down: true });
      await holdScreenMouse(button);
      try {
        await delay(ms);
        await showScreenCursor(point, { label: "Release", down: false });
      } finally {
        await releaseScreenMouse().catch(() => undefined);
      }
      await delay(120);
      lines.push(`Held the ${button} mouse button at ${Math.round(point.x)},${Math.round(point.y)} for ${ms} ms.`);
      continue;
    }
    if (step.action === "move") {
      const point = await pointAt(step.x, step.y);
      await showScreenCursor(point, { label: "Move" });
      await moveScreenPointer(point.x, point.y);
      lines.push(`Moved the pointer to ${Math.round(point.x)},${Math.round(point.y)}.`);
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(2);
  return {
    ok: true,
    summary: lines[0]?.replace(/\.$/, "") ?? "Done",
    content: `${lines.join("\n")}\nDone in ${seconds}s. No screenshot was taken; take screen snapshot only if you need to see the result.`,
    resource: "desktop",
  };
}

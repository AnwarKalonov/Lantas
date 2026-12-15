/**
 * Sky: a compact computer-use action language and change check.
 *
 * Learned from the agents that came before Lantas:
 * - UI-TARS writes one short call per move, e.g.
 *   `click(start_box='[500,120,620,160]')`, with points on a 0–1000 grid.
 * - Agent S checks what changed after a move instead of assuming it worked.
 * - Fazm and Open Interpreter keep the loop native, local and cheap: batch
 *   the steps, and bring back one fresh look at the end.
 *
 * Nothing here touches the screen. The parser is pure so it can be checked
 * on its own, and screenControl runs the steps with the real native actions.
 */

export interface SkyTarget {
  /** Whole-screen fractions (0–1) or the 0–1000 grid UI-TARS models emit. */
  x?: number;
  y?: number;
  ref?: string;
  cell?: string;
}

export type SkyAction =
  | ({ kind: "click"; count: number; button: "left" | "right" } & SkyTarget)
  | { kind: "type"; text: string; submit: boolean; ref?: string }
  | { kind: "key"; key: string; modifiers: string[] }
  | ({ kind: "scroll"; dx: number; dy: number } & SkyTarget)
  | { kind: "drag"; from: SkyTarget; to: SkyTarget }
  | { kind: "wait"; ms: number }
  | { kind: "finished" }
  | { kind: "call_user" };

export interface ParsedSky {
  actions: SkyAction[];
  errors: string[];
}

const MAX_STEPS = 16;
/** UI-TARS `wait()` means "let the screen settle". One second is enough. */
const WAIT_MS = 1000;

const MODIFIERS: Record<string, string> = {
  cmd: "cmd",
  command: "cmd",
  "⌘": "cmd",
  meta: "cmd",
  super: "cmd",
  win: "cmd",
  ctrl: "ctrl",
  control: "ctrl",
  "⌃": "ctrl",
  alt: "alt",
  opt: "alt",
  option: "alt",
  "⌥": "alt",
  shift: "shift",
  "⇧": "shift",
};

/** Splits `key='cmd+c'` style arguments without breaking quoted commas. */
function parseArgs(body: string): Record<string, string> {
  const args: Record<string, string> = {};
  let i = 0;
  const n = body.length;
  const skip = () => {
    while (i < n && /[\s,]/.test(body[i])) i += 1;
  };
  while (i < n) {
    skip();
    if (i >= n) break;
    const keyStart = i;
    while (i < n && /[A-Za-z0-9_]/.test(body[i])) i += 1;
    const key = body.slice(keyStart, i).toLowerCase();
    while (i < n && /\s/.test(body[i])) i += 1;
    if (!key || body[i] !== "=") {
      // A bare value is allowed for a single-argument call, e.g. wait(500).
      if (!key) {
        i += 1;
        while (i < n && body[i] !== ",") i += 1;
      }
      continue;
    }
    i += 1;
    while (i < n && /\s/.test(body[i])) i += 1;
    let value = "";
    const quote = body[i];
    if (quote === "'" || quote === '"' || quote === "`") {
      i += 1;
      while (i < n && body[i] !== quote) {
        if (body[i] === "\\" && i + 1 < n) {
          const next = body[i + 1];
          value += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
        } else {
          value += body[i];
          i += 1;
        }
      }
      i += 1;
    } else if (quote === "[") {
      const end = body.indexOf("]", i);
      value = body.slice(i + 1, end === -1 ? n : end).trim();
      i = end === -1 ? n : end + 1;
    } else {
      const start = i;
      while (i < n && body[i] !== ",") i += 1;
      value = body.slice(start, i).trim();
    }
    args[key] = value;
  }
  return args;
}

/** Reads `[x1, y1, x2, y2]` as a centre point. */
function centreOfBox(raw: string | undefined): { x: number; y: number } | null {
  if (!raw) return null;
  const numbers = raw
    .replace(/[\[\]()]/g, " ")
    .split(/[\s,]+/)
    .filter((part) => part.trim() !== "")
    .map((part) => Number(part))
    .filter((value) => Number.isFinite(value));
  if (numbers.length < 2) return null;
  if (numbers.length >= 4) {
    return { x: (numbers[0] + numbers[2]) / 2, y: (numbers[1] + numbers[3]) / 2 };
  }
  return { x: numbers[0], y: numbers[1] };
}

function numberArg(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function targetFrom(args: Record<string, string>): SkyTarget | null {
  const box = centreOfBox(args.start_box ?? args.box ?? args.point);
  const x = box?.x ?? numberArg(args.x);
  const y = box?.y ?? numberArg(args.y);
  const ref = args.ref?.trim() || undefined;
  const cell = args.cell?.trim() || undefined;
  if (x === undefined && y === undefined && !ref && !cell) return null;
  return { ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ref, cell };
}

function splitChord(value: string): { key: string; modifiers: string[] } | null {
  const tokens = value
    .trim()
    .split(/[\s+]+/)
    .filter(Boolean);
  if (!tokens.length) return null;
  const modifiers: string[] = [];
  const keys: string[] = [];
  for (const token of tokens) {
    const mod = MODIFIERS[token.toLowerCase()];
    if (mod) modifiers.push(mod);
    else keys.push(token);
  }
  const key = keys.pop() ?? "";
  if (!key) return null;
  for (const extra of keys) {
    const mod = MODIFIERS[extra.toLowerCase()];
    if (mod) modifiers.push(mod);
    else modifiers.push(extra.toLowerCase());
  }
  return { key, modifiers: [...new Set(modifiers)] };
}

function actionFrom(name: string, args: Record<string, string>): SkyAction | string {
  const lower = name.toLowerCase();
  const target = targetFrom(args);
  if (
    [
      "click",
      "left_click",
      "left_single",
      "left_double",
      "double_click",
      "right_click",
      "right_single",
      "right_double",
      "middle_click",
    ].includes(lower)
  ) {
    if (!target) return "click needs start_box, x and y, a cell or a ref";
    const count = lower.includes("double") ? 2 : Math.max(1, Math.min(3, numberArg(args.count) ?? 1));
    const button: "left" | "right" = lower.startsWith("right") ? "right" : "left";
    return { kind: "click", ...target, count, button };
  }
  if (lower === "drag") {
    const from = targetFrom({
      ...(args.start_box ? { start_box: args.start_box } : {}),
      ...(args.from_ref ? { ref: args.from_ref } : {}),
      ...(args.from_cell ? { cell: args.from_cell } : {}),
    });
    const to = targetFrom({
      ...(args.end_box ? { start_box: args.end_box } : {}),
      ...(args.to_ref ? { ref: args.to_ref } : {}),
      ...(args.to_cell ? { cell: args.to_cell } : {}),
    });
    if (!from || !to) return "drag needs start_box and end_box";
    return { kind: "drag", from, to };
  }
  if (lower === "hotkey" || lower === "key" || lower === "press") {
    const raw = args.key ?? args.keys ?? args.hotkey ?? "";
    const chord = splitChord(raw);
    if (!chord) return `${lower} needs a key, e.g. key='cmd+c'`;
    const listed = (args.modifiers ?? "")
      .split(/[\s,+]+/)
      .filter(Boolean)
      .map((token) => MODIFIERS[token.toLowerCase()] ?? token.toLowerCase());
    return {
      kind: "key",
      key: chord.key,
      modifiers: [...new Set([...chord.modifiers, ...listed])],
    };
  }
  if (lower === "type" || lower === "write" || lower === "input" || lower === "insert" || lower === "paste") {
    let text = args.content ?? args.text ?? args.value ?? "";
    // Models write a literal \n to mean Return; a real newline may already be there.
    text = text.replace(/\\n/g, "\n");
    let submit = false;
    if (text.endsWith("\n") || args.submit === "true" || args.enter === "true") {
      submit = true;
      text = text.replace(/\n+$/, "");
    }
    if (!text && !submit) return "type needs content";
    const ref = args.ref?.trim() || undefined;
    return { kind: "type", text, submit, ...(ref ? { ref } : {}) };
  }
  if (lower === "scroll") {
    const direction = (args.direction ?? args.dir ?? "down").toLowerCase();
    const amount = Math.max(1, Math.min(30, numberArg(args.amount) ?? 4));
    let dx = numberArg(args.dx) ?? 0;
    let dy = numberArg(args.dy) ?? 0;
    if (!dx && !dy) {
      if (direction.startsWith("up")) dy = -amount;
      else if (direction.startsWith("left")) dx = -amount;
      else if (direction.startsWith("right")) dx = amount;
      else dy = amount;
    }
    const at = targetFrom({ start_box: args.start_box ?? "" });
    return { kind: "scroll", dx, dy, ...(at ?? {}) };
  }
  if (lower === "wait" || lower === "sleep") {
    const ms = numberArg(args.ms ?? args.timeout) ?? (numberArg(args.seconds) ?? 0) * 1000;
    return { kind: "wait", ms: Math.max(80, Math.min(8000, ms || WAIT_MS)) };
  }
  if (lower === "move" || lower === "mouse_move") return "move is not a separate Sky step; click or scroll at the target instead";
  if (lower === "finished" || lower === "finish" || lower === "done") return { kind: "finished" };
  if (lower === "call_user" || lower === "ask_user") return { kind: "call_user" };
  return `unknown step “${name}”`;
}

/**
 * Reads Sky steps from one line, several lines, or a mix.
 * Unknown or malformed steps are kept as errors so the caller can report
 * them without losing the steps that did parse.
 */
export function parseSky(input: string): ParsedSky {
  const actions: SkyAction[] = [];
  const errors: string[] = [];
  const text = String(input ?? "");
  let i = 0;
  let guard = 0;
  while (i < text.length && guard < 120) {
    guard += 1;
    const match = /[A-Za-z_][A-Za-z0-9_]*\s*\(/.exec(text.slice(i));
    if (!match) break;
    const start = i + match.index;
    const open = start + match[0].length - 1;
    const name = match[0].slice(0, match[0].indexOf("(")).trim();
    // Find the matching close paren, skipping quoted text.
    let depth = 0;
    let j = open;
    let quote = "";
    for (; j < text.length; j += 1) {
      const ch = text[j];
      if (quote) {
        if (ch === "\\") j += 1;
        else if (ch === quote) quote = "";
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") quote = ch;
      else if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) {
      errors.push(`unclosed call “${name}”`);
      break;
    }
    const body = text.slice(open + 1, j);
    const action = actionFrom(name, parseArgs(body));
    if (typeof action === "string") errors.push(action);
    else actions.push(action);
    i = j + 1;
    if (actions.length >= MAX_STEPS) {
      if (text.slice(i).trim()) errors.push(`only the first ${MAX_STEPS} steps were kept`);
      break;
    }
  }
  if (!actions.length && !errors.length) errors.push("no steps found");
  return { actions, errors };
}

/** A short label for one step, used in the run log. */
export function skyStepLabel(step: SkyAction): string {
  switch (step.kind) {
    case "click":
      return `${step.button === "right" ? "right-click" : "click"}${
        step.count > 1 ? ` ×${step.count}` : ""
      } ${step.ref ? `ref ${step.ref}` : step.cell ? `cell ${step.cell}` : `at ${Math.round(step.x ?? 0)},${Math.round(step.y ?? 0)}`}`;
    case "type":
      return `type “${step.text.length > 36 ? `${step.text.slice(0, 36)}…` : step.text}”${step.submit ? " then Return" : ""}`;
    case "key":
      return `press ${[...step.modifiers, step.key].join("+")}`;
    case "scroll":
      return `scroll ${step.dx ? `${step.dx > 0 ? "right" : "left"} ${Math.abs(step.dx)}` : `${step.dy > 0 ? "down" : "up"} ${Math.abs(step.dy)}`}`;
    case "drag":
      return "drag";
    case "wait":
      return `wait ${step.ms} ms`;
    case "finished":
      return "finished";
    case "call_user":
      return "call_user";
  }
}

export interface SkyTreeNode {
  role?: string;
  title?: string;
  value?: string;
  focused?: boolean;
}

export interface SkyTreeLike {
  app?: string;
  window?: string;
  elements?: SkyTreeNode[];
}

/**
 * A cheap fingerprint of what the front window shows. Agent S calls this the
 * expectation check: if the screen after a batch has the same fingerprint,
 * the step probably did nothing and the agent should look again, not repeat.
 */
export function skySignature(tree: SkyTreeLike | null | undefined): string {
  if (!tree) return "none";
  const elements = Array.isArray(tree.elements) ? tree.elements : [];
  const focused = elements.find((element) => element.focused);
  const head = elements
    .slice(0, 18)
    .map((element) => `${element.role ?? ""}:${element.title ?? ""}:${element.value ?? ""}`)
    .join("|");
  return `${tree.app ?? ""}/${tree.window ?? ""}/${elements.length}/${
    focused ? `${focused.role ?? ""}:${focused.title ?? ""}:${focused.value ?? ""}` : ""
  }/${head}`;
}

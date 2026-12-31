/**
 * Which desktop steps could cost something. Ported from OpenSky
 * (vendor/opensky, `app/controls/cost.js` and the target lookup idea from
 * `app/controls/map.js`; MIT, see `vendor/opensky/VENDOR.md`).
 *
 * Local facts come first: the step's declared effect, the words on the
 * control under a click and the front app. A model can only add a question,
 * never remove one. Sky asks the person before it runs a step that pays,
 * deletes, sends, moves, runs, agrees, records or cannot be named.
 */
import type { DesktopStep } from "./desktop";
import { readScreenTree, screenInfo } from "./screenControl";

export const SKY_EFFECTS = ["none", "pay", "delete", "run", "send", "move", "agree"] as const;
export type SkyEffect = (typeof SKY_EFFECTS)[number];

const declared = ["pay", "delete", "run", "send", "move", "agree"];
// The first match wins, so the most expensive reading is the one we ask about.
const order = ["pay", "delete", "run", "send", "record", "move", "agree"];

export function isSkyEffect(value: unknown): value is SkyEffect {
  return typeof value === "string" && (SKY_EFFECTS as readonly string[]).includes(value);
}

// Words on buttons. Latin words need a boundary, so “Bookmarks” isn’t “Book”.
// Scripts without spaces match anywhere in the name.
const latin: Record<string, string[]> = {
  pay: [
    "pay(?:ment)?",
    "buy",
    "purchase",
    "check ?out",
    "subscribe",
    "donate",
    "transfer",
    "withdraw",
    "bid",
    "book(?: (?:now|it|this|room|flight|ticket|table).*)?",
    "reserve",
    "order(?: now)?$",
    "(?:place|complete|submit|confirm) (?:your |my |the )?(?:order|booking|payment|purchase)",
    "pagar",
    "comprar",
    "payer",
    "acheter",
    "commander",
    "bezahlen",
    "kaufen",
    "kostenpflichtig",
    "paga",
    "acquista",
    "betalen",
    "kopen",
    "оплатить",
    "купить",
    "zapłać",
    "kup",
  ],
  delete: [
    "delete",
    "remove",
    "erase",
    "trash",
    "discard",
    "uninstall",
    "wipe",
    "destroy",
    "don[’']?t save",
    "clear (?:all|history|data)",
    "empty (?:trash|bin|recycle bin)",
    "(?:close|deactivate) account",
    "reset (?:all|everything|settings|device|this pc)",
    "format (?:disk|drive|card)",
    "eliminar",
    "borrar",
    "supprimer",
    "effacer",
    "löschen",
    "entfernen",
    "excluir",
    "apagar",
    "elimina",
    "verwijderen",
    "удалить",
    "usuń",
  ],
  send: [
    "send",
    "post",
    "publish",
    "share",
    "submit",
    "tweet",
    "invite",
    "enviar",
    "publicar",
    "compartir",
    "compartilhar",
    "envoyer",
    "publier",
    "partager",
    "senden",
    "veröffentlichen",
    "teilen",
    "invia",
    "pubblica",
    "condividi",
    "verzenden",
    "delen",
    "отправить",
    "опубликовать",
    "wyślij",
  ],
  move: ["move", "rename", "new folder with selection", "replace"],
  agree: [
    "allow",
    "authori[sz]e",
    "approve",
    "grant",
    "install",
    "sign(?: (?:now|here|document))?$",
    "deploy",
    "merge",
    "i agree",
  ],
};
const unspaced: Record<string, RegExp> = {
  pay: /支付|付款|购买|購買|下单|下單|订购|訂購|結帳|结账|結賬|購入|注文|支払|予約する|결제|구매|주문|지불|ادفع|شراء|دفع|भुगतान|खरीद/u,
  delete:
    /删除|刪除|移除|清空|卸载|解除安裝|削除|消去|ゴミ箱|삭제|제거|비우기|حذف|हटाएं|मिटाएं/u,
  send: /发送|發送|傳送|发布|發佈|發布|分享|提交|送信|投稿|共有|公開|보내기|전송|게시|공유|제출|إرسال|نشر|مشاركة|भेजें|साझा/u,
  move: /移动|移動|重命名|重新命名|名前を変更|이동|이름 변경/u,
  agree:
    /授权|授權|允许|允許|批准|安装|安裝|許可|承認|インストール|허용|승인|설치/u,
};
const patterns: Array<[string, RegExp]> = Object.entries(latin).map(([kind, words]) => [
  kind,
  new RegExp(
    "(?:^|[^\\p{L}\\p{N}])(?:" + words.join("|") + ")(?=$|[^\\p{L}\\p{N}])",
    "iu",
  ),
]);
// These look expensive but only open a page or sort a list.
const harmless =
  /^(?:orders|order (?:by|history)|posts$|bookings$|payments?$|shared|move (?:up|down))/i;
// “Allow all cookies” gives a website nothing that another click can't take back.
const cookies =
  /\ballow\b.*\bcookies\b|(?:允许|允許).*cookie|쿠키.*허용|(?:クッキー|cookie).*許可/i;

/** The kind of cost a control's visible name suggests, or null. */
export function skyNamed(name: string | undefined | null): string | null {
  if (!name || harmless.test(name)) return null;
  for (const [kind, pattern] of patterns) {
    if (pattern.test(name) || unspaced[kind]?.test(name)) {
      return kind === "agree" && cookies.test(name) ? null : kind;
    }
  }
  return null;
}

// Matched against an app name or bundle ID. Lantas reads app display names,
// so the common Mac terminal and editor names are included too.
const terminals =
  /terminal|iterm|warp|ghostty|kitty|alacritty|wezterm|hyper|tabby|rio\b|^(?:cmd|powershell|pwsh|conhost|wsl|bash|putty|mintty|openconsole)(?:\.exe)?$|vscode|visual studio code|^code(?: - insiders)?(?:\.exe)?$|cursor|todesktop|windsurf|vscodium|zed|jetbrains|idea64|pycharm|webstorm/i;
const messengers =
  /mobilesms|whatsapp|telegram|signal|slack|discord|teams|messenger|wechat|xinwechat|line\b|kakao|viber|skype|zoom|lark|feishu|dingtalk/i;
const mail = /apple\.mail|outlook|thunderbird|spark|airmail|olk(?:\.exe)?$/i;
const files = /apple\.finder|^explorer(?:\.exe)?$/i;

const editing =
  /^(?:shift\+)?(?:tab|escape|left|right|up|down|home|end|pageup|pagedown|backspace|[a-z0-9,./=[\]-])$/i;
const commands =
  /^(?:primary|ctrl|alt|shift)(?:\+(?:primary|ctrl|alt|shift))?\+(?:tab|left|right|up|down|home|end|pageup|pagedown|[a-z0-9,./=[\]-])$/i;

// Return and Space press whatever is focused, so they need to know where.
function submits(step: DesktopStep, app: string): string | null {
  if (!app) return "unknown";
  if (terminals.test(app)) return "run";
  if (messengers.test(app)) return "send";
  return step.effect === "none" ? null : "unknown";
}

function keyKind(step: DesktopStep, app: string, platform: string): string | null {
  if (step.action !== "press") return null;
  const chord = step.text.toLowerCase();
  if (chord === "enter" || chord === "return" || chord === "space") return submits(step, app);
  if (chord === "shift+enter" || chord === "shift+return") return null;
  if (/\+enter$/.test(chord) || /\+return$/.test(chord)) return "send";
  if (/(?:^|\+)(?:delete|backspace)$/.test(chord)) {
    if (chord === "backspace") return null;
    if (chord === "delete" && (platform === "darwin" || (app && !files.test(app)))) return null;
    return "delete";
  }
  if (!commands.test(chord)) return editing.test(chord) ? null : "unknown";
  // Match the held keys, without changing the chord shown or sent. Keep
  // unfamiliar combinations above on the stricter "unknown" review path.
  const modifiers = chord.split("+");
  const key = modifiers.pop();
  const ctrl = modifiers.includes("ctrl");
  const primary = modifiers.includes("primary") || (platform !== "darwin" && ctrl);
  if (key === "d" && primary && modifiers.includes("shift") && mail.test(app)) return "send";
  if (key === "v" && primary && modifiers.includes("alt")) return "move";
  // A pasted line break runs the command in front of it.
  if (key === "v" && (primary || ctrl) && !modifiers.includes("alt") && (!app || terminals.test(app))) {
    return app ? "run" : "unknown";
  }
  return null;
}

export interface SkyCostContext {
  /** Name of the control under the click, from the accessibility tree. */
  name?: string;
  /** App in front (bundle ID or display name). */
  app?: string;
  platform?: string;
}

/**
 * Why this step could cost something (pay, delete, run, send, record, move,
 * agree or unknown), or null when it is harmless. Same order as OpenSky.
 */
export function skyStepCost(step: DesktopStep, context: SkyCostContext = {}): string | null {
  const found: Array<string | null> = [];
  const app = context.app ?? "";
  const platform = context.platform ?? "darwin";
  if (declared.includes(step.effect ?? "")) found.push(step.effect ?? null);
  if (step.action === "click" || step.action === "double_click" || step.action === "right_click") {
    const kind = skyNamed(context.name);
    if (kind) found.push(kind);
    // Nothing on this computer or in the request says what this click does.
    else if (!context.name && step.effect !== "none") found.push("unknown");
  }
  if (step.action === "press") found.push(keyKind(step, app, platform));
  if (step.action === "type" && /[\r\n]/.test(step.text)) found.push(submits(step, app));
  return (
    order.find((kind) => found.includes(kind)) ?? (found.includes("unknown") ? "unknown" : null)
  );
}

/** The most serious kind in a batch, for one question. */
export function skyWorstCost(kinds: string[]): string | null {
  return order.find((kind) => kinds.includes(kind)) ?? kinds.find((kind) => kind === "unknown") ?? null;
}

const QUESTIONS: Record<string, { title: string; detail: string }> = {
  pay: { title: "Allow a payment?", detail: "This step spends money." },
  delete: { title: "Allow deleting?", detail: "This step removes something." },
  run: { title: "Allow running a command?", detail: "This step runs a command or a script." },
  send: { title: "Allow sending?", detail: "This step sends, posts, publishes or shares something." },
  move: { title: "Allow moving or renaming?", detail: "This step moves or renames something." },
  agree: { title: "Allow agreeing or installing?", detail: "This step accepts terms, installs something or gives access." },
  record: { title: "Allow recording?", detail: "This step records the screen." },
  unknown: { title: "Allow this step?", detail: "This step may do something that cannot be undone." },
};

export function skyCostQuestion(kind: string): { title: string; detail: string } {
  return QUESTIONS[kind] ?? QUESTIONS.unknown;
}

export interface SkyTargets {
  /** App in front when the tree was read ("" when unknown). */
  app: string;
  /** Control name under each step's click point, or null. */
  names: Array<string | null>;
}

/**
 * Reads the front app's accessibility tree once and names the control under
 * each 0–1000 click point. The smallest titled control that contains the
 * point wins, so a button beats the window behind it. Failures are silent:
 * a missing tree only means a click cannot be named, and an unnamed click
 * with a declared effect asks the person first.
 */
export async function skyClickTargets(steps: DesktopStep[]): Promise<SkyTargets> {
  const names: Array<string | null> = steps.map(() => null);
  let app = "";
  try {
    const [tree, info] = await Promise.all([readScreenTree(), screenInfo()]);
    app = String(tree?.app ?? "");
    const elements = Array.isArray(tree?.elements) ? tree.elements : [];
    steps.forEach((step, index) => {
      if (step.action !== "click" && step.action !== "double_click" && step.action !== "right_click") return;
      if (typeof step.x !== "number" || typeof step.y !== "number") return;
      const px = info.x + (step.x / 1000) * info.width;
      const py = info.y + (step.y / 1000) * info.height;
      let best: { name: string; area: number } | null = null;
      for (const element of elements) {
        const w = Number(element.w);
        const h = Number(element.h);
        if (!(w > 0) || !(h > 0)) continue;
        if (px < element.x || px > element.x + w || py < element.y || py > element.y + h) continue;
        const name = String(element.title || element.value || "").trim();
        if (!name) continue;
        const area = w * h;
        if (!best || area < best.area) best = { name, area };
      }
      if (best) names[index] = best.name;
    });
  } catch {
    /* no tree: leave the targets unnamed */
  }
  return { app, names };
}

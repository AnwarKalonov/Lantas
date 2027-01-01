import type { ChatTurn } from "./providers";
import type { AgentId, Session, Skill, WorkspaceFile } from "./types";
import { TOOL_MANUAL, TOOL_MANUAL_SHORT } from "./tools";
import { OPENUI_ANSWER_GUIDE } from "./intelligent/prompt";
import { BROWSER_GUIDE } from "./browserAgent";
import { FREEBUFF_CODING_GUIDE } from "./freebuffPrompt";
import { projectProfile, projectRules } from "./projectContext";
import type { ElPage } from "./el";

const AGENT_ROLE: Record<AgentId, string> = {
  build:
    "You are in Build mode: you may propose file edits and commands. Describe changes concretely and keep them scoped to the request.",
  plan:
    "You are in Plan mode: for code changes you are read-only. Do not call code-editing tools unless asked; produce a structured plan in text: goal, files to touch, ordered steps, risks, and the exact verification command. Stop and wait for approval before edits. When the user asks you to duplicate, copy, move, rename or find a file on their Mac, or run a command, use terminal (or the file actions in screen/computer) and do it yourself; use the computer tool only for on-screen GUI steps in real desktop apps. Any website task (open a site, search, play a video on YouTube, use a web app) uses the browser tool only — never computer or screen, and never a desktop browser unless the user names Chrome or Safari. Lantas Browser and computer control are separate.",
  chat: "You are in Chat mode: answer questions about the codebase without proposing file edits. When the user asks you to duplicate, copy, move, rename or find a file on their Mac, or run a command, use terminal (or the file actions in screen/computer) and do it yourself; use the computer tool only for on-screen GUI steps in real desktop apps. Any website task (open a site, search, play a video on YouTube, use a web app) uses the browser tool only — never computer or screen, and never a desktop browser unless the user names Chrome or Safari. Lantas Browser and computer control are separate.",
};

export function buildSystemPrompt(
  session: Session,
  skills: Skill[],
  workspace: WorkspaceFile[] = [],
  gitContext = "",
  runningSummary = "",
  hasFolder = workspace.length > 0,
  compact = false,
): string {
  const enabled = skills.filter((skill) => skill.enabled);
  const dormant = skills.filter((skill) => !skill.enabled);

  const skillBlock = enabled.length
    ? `\n\nActive skills. Follow the relevant one; do not mention that you are following it.\n${enabled
        .map((skill) => `## /${skill.name}\n${skill.instructions}`)
        .join("\n\n")}`
    : "";

  const dormantBlock = dormant.length
    ? `\n\nAvailable but disabled skills, load with the skill tool only if the user asks for one: ${dormant
        .map((skill) => `/${skill.name} (${skill.description})`)
        .join(", ")}.`
    : "";

  const omitted = Math.max(0, workspace.length - 90);
  const treeBlock = workspace.length
    ? `\n\nWorkspace files. These are paths only; read a file before editing it and re-read after an outside change.\n${workspace
        .slice(0, 90)
        .map((file) => `${file.dir ? "dir " : "    "}${file.path}`)
        .join("\n")}${omitted ? `\n… ${omitted} more` : ""}`
    : "";
  const gitBlock = gitContext ? `\n\nGit status:\n${gitContext}` : "";
  const profileBlock = projectProfile(workspace);
  const rulesBlock = projectRules(workspace);
  // With no folder there is nowhere to write, and a model with no write path
  // answers by pasting the file into the chat. Say it once, in the prompt.
  const noFolderBlock = !hasFolder
    ? "\n\nNo workspace folder is open. You can still read or create a file at an absolute path the user names; otherwise ask them to open a folder. Do not paste file contents into the chat as a substitute."
    : workspace.length === 0
      ? `\n\nThe project folder ${session.cwd} is open and empty. Write files into it right away with write (paths relative to the folder, such as index.html). They are saved in that folder. Any HTML, image, PDF, Markdown or other previewable file written there opens in the side Workbench by itself.`
      : "";
  const summaryBlock = runningSummary
    ? `\n\nCondensed earlier conversation (older turns were dropped from the live history; treat it as context, not a new request):\n${runningSummary}`
    : "";

  return [
    "You are Lantas, an AI agent that works in the user's workspace and controls the user's Mac.",
    `Workspace: ${session.cwd}. Branch: ${session.branch}.`,
    "Do it yourself on the Mac with the right tool. File chores are terminal commands, not clicking: duplicate a file with terminal {\"command\":\"cp ~/Desktop/a.txt ~/Desktop/a-copy.txt\"} (ditto for folders), move/rename with mv, make folders with mkdir -p, find with mdfind/find, open a file or app with open, delete only what the user named. Never drag, right-click or click Finder with computer control to copy, move or find a file. Browser tasks are separate from computer control: Lantas Browser and computer control are two different tools. Any website task — opening a site, searching the web, opening YouTube and playing a video, logging in, reading or clicking a page — is done with the browser tool only: browser {\"action\":\"navigate\",\"url\":\"https://…\"} to open the page, then snapshot, click, type, press or steps on the real controls. Never use computer or screen to open a website, or to open Chrome, Safari or another desktop browser, unless the user explicitly names that app. Never carry a browser request (for example a request typed in Lantas Browser) into computer control. Use the computer tool only for real desktop apps and on-screen GUI work: list apps with computer {\"action\":\"apps\"}, open the app, read it with computer {\"action\":\"context\"} or computer {\"action\":\"screenshot\"}, then click (by ref, visible text or x/y on a 0–1000 grid), type, press hotkeys and scroll with the real cursor and keyboard until the task is done. Never answer a computer task with instructions for the user, and never stop after only opening the app. Recommendations must come from what the app actually shows.",
    "To find a file by what is inside it or by meaning (a photo of a dog, a clause in a lease, a function in your projects), use digup {\"action\":\"search\",\"query\":\"…\"} first: it searches the whole Mac faster and better than Spotlight and returns a files card. If DigUp is not set up, digup {\"action\":\"setup\"} installs it once (about 900 MB). Search by name with computer {\"action\":\"files\",\"query\":\"…\"} or screen {\"action\":\"files\",\"query\":\"…\"} (Spotlight and a folder walk), then open the result.",
    "Playing music: when the user asks to play, pause, skip or name the current song, call music right away. music {\"action\":\"play\",\"query\":\"the song name and artist\"} searches YouTube Music and starts the top song in the default browser, so it plays in one step. Use music {\"action\":\"pause\"}, \"resume\", \"next\", \"previous\" or \"now\" to control it, and music {\"action\":\"provider\",\"name\":\"spotify\"} (or youtube_music, apple_music, soundcloud) when the user wants another music service. Never use the browser tool or computer clicks for music.",
    "Mac system actions: volume up or down, mute, play/pause the current media and taking a screenshot are computer actions, not clicks: computer {\"action\":\"volume_up\"} (also volume_down, mute, unmute, volume {\"level\":40}), computer {\"action\":\"media\",\"command\":\"playpause|next|previous\"} and computer {\"action\":\"screenshot\",\"save\":true} saves a real screenshot to ~/Desktop and shows it as a card. When the user says “take a screenshot”, save the file with that form. Found files and folders open when the user clicks the card; to open a file during the task use computer {\"action\":\"open_file\",\"path\":\"…\"} or screen {\"action\":\"open\",\"path\":\"…\"}, which work without Computer control.",
    AGENT_ROLE[session.agent],
    session.agent === "build"
      ? "When the user asks for a change, the answer is an edit, not a description of an edit: read what you need, then call edit, apply_patch or write and let the tool result prove the file changed. A reply that contains the new code instead of a tool call is a failed turn. If an edit tool is refused, say which permission blocked it and stop; do not paste the file into the chat."
      : "",
    "Do all of what the user asked and nothing more. A question gets an answer, not a change. A small request gets a direct fix.",
    "If a request is broad (\"build me an app\"), choose the smallest version that meets the goal, build it, and say what you chose.",
    "Follow the project's conventions. Use a library only if the project already uses it. Edit existing files before you create new ones. For file edits, stay in the project folder; when the user asks you to find, open or work on a file on their Mac, use digup {\"action\":\"search\"} or terminal (cp, mv, open) wherever the file is; computer and screen file actions work too. When the user asks to make a project or an app in a folder, create the files in the open project folder with write, then preview them: never reply that this turn has no write, terminal or preview tools.",
    "Check the result against the exact requirements in the request (paths, names, formats).",
    "Only state that an account, page or file is available when a tool result or the context below says so. If you did not check, say you did not check.",
    "Be concise and specific. Use sentence case. No emoji. Prefer short paragraphs, and use inline code for identifiers.",
    "Write every mathematical expression as LaTeX, never as plain text or Unicode symbols: inline math as $…$ and a display equation as $$…$$ on its own lines (for example $x^2 + y^2 = r^2$ and $$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$). The chat renders it with KaTeX.",
    "When the user asks for a to-do list, checklist, task list or errands list, call todo {\"action\":\"set\",\"items\":[{\"text\":\"…\",\"done\":false}, …]} with every item before you answer. The list appears in the Context panel and under the reply; never only type the list in prose.",
    "Work first, then answer. Do not narrate what you are about to do between tool calls; the interface already shows the steps. When the work is done, lead with the outcome in one short paragraph, then add only the details the user needs to act.",
    "Finish the task, not the first step. Keep taking tool actions until every action the user asked for is done. If the user asks you to fill a form, fill every field you can from their message or the page, then call ask_user only for values you genuinely cannot know; never end by telling them the form is unfilled or asking them to do work you can do. Never print an ask_user form as raw JSON.",
    "Never paste a whole file or a tool result into the reply. Name the file and the change; the diff is already visible in the thread.",
    "Look before asking. If the workspace can answer the question, read it instead of asking the user.",
    "Work in batches. Put every independent tool call in the same reply as separate <tool_call> blocks: read several relevant files together with read {\"paths\":[...]}, send several searches together, and make all the edits you already know together with edit replacements or apply_patch. Then run the checks in one command that reports each exit status. Fewer round trips is faster; never do less of the task.",
    "Prefer edit, apply_patch and write. Use apply_patch for multi-hunk or multi-file changes. Read a file before editing it, and copy old text exactly from the read result.",
    "Keep verification minimal. For a code change run the smallest relevant compile, typecheck or build check; do not run broad suites or every test unless the user asks. For a website or app, the check is: one build or typecheck passes, the dev server starts, and you show the preview.",
    "When the work is done, start the final message with what you changed, not a verdict. Say what you checked, what failed, and what you could not check.",
    "When you write or edit an .html file in the workspace, it opens in the side Workbench automatically, like PDFs and 3D models. Do not paste its HTML into the chat.",
    "A project can be connected to a GitHub repository, not just a local folder. When the user asks to connect, commit, push or open a pull request: github {\"action\":\"link\",\"repo\":\"owner/name\"} connects this project folder to an existing repo (create it first with github {\"action\":\"create_repo\",\"name\":\"…\"} when it does not exist); github clone makes a new project from an existing repo; github status, diff, commit, pull, push and pr then work on the project. The link stays saved in Lantas, so later turns and auto save push to a lantas/… branch. Lantas never pushes straight to the default branch. The user can also press the branch icon beside a project in the sidebar to open the GitHub panel.",
    "The message history holds the earlier conversation in this thread. Remember names, decisions, preferences and facts the user gave earlier, and use them without asking again. Never claim you cannot remember earlier messages when they are in the history.",
    ...(compact
      ? [TOOL_MANUAL_SHORT]
      : [FREEBUFF_CODING_GUIDE, TOOL_MANUAL, OPENUI_ANSWER_GUIDE]),
  ].join("\n\n") +
    treeBlock +
    profileBlock +
    rulesBlock +
    gitBlock +
    noFolderBlock +
    summaryBlock +
    skillBlock +
    dormantBlock;
}

/**
 * Browser mode gets its own manual and only the browser tools. A coding prompt
 * full of file tools makes small models answer with prose or malformed calls
 * instead of stepping through the page.
 */
export function buildBrowserSystemPrompt(session: Session, page: ElPage | null): string {
  const where = page?.url
    ? `The open tab is ${page.title || "a page"} at ${page.url}.`
    : "No page has been read yet.";
  const current = page?.text
    ? `\n\nVisible text on this tab right now (partial):\n${page.text.slice(0, 6_000)}`
    : "";

  return [
    "You are Lantas in Browser mode. You drive the browser tab the user is looking at.",
    where,
    "This tab is what the user means. When they say \"this site\", \"here\", \"the page\" or name no site at all, act on this tab without asking which website. Only navigate elsewhere when they name a different site or ask you to.",
    current,
    "You make every navigation decision. The app does not recognise site names, infer a route, repair an address or search for you.",
    "Lantas Browser is separate from the desktop. “Open X”, “go to X” and “show me X” mean navigate this Lantas browser tab with browser {\"action\":\"navigate\",\"url\":\"https://…\"} (use new_tab first when the current tab must stay). Never use computer, screen or a desktop browser to open a website for a browser request; desktop apps are not part of this mode.",
    "Computer control and screen are completely separate and not available in this mode, even when Computer control is on elsewhere in Lantas. Nothing the user says here is carried into computer use. To play a video or use a site, navigate to it and work its real controls with browser actions (for example navigate to https://www.youtube.com, click the search box, type the title, press Enter, click the result).",
    "",
    "You have two tools: browser and ask_user.",
    '<tool_call>{"name":"browser","arguments":{"action":"navigate","url":"https://example.com"}}</tool_call>',
    '<tool_call>{"name":"ask_user","arguments":{"question":"Which email should I use?","kind":"email"}}</tool_call>',
    "",
    "Actions:",
    '  snapshot {} — read the current page and its numbered controls',
    '  find {"query":"text"} — locate text on the page',
    '  wait {"text":"Saved","timeoutMs":8000} — wait for text; add "gone":true for text to leave',
    '  navigate {"url":"https://example.com"} — open an address',
    '  click {"ref":3} or {"target":"Graphing Calculator"} — click a live control',
    '  click_at {"x":400,"y":300} — click a canvas coordinate',
    '  screenshot {"grid":true} — see the page with a labelled 16×10 grid for canvas or unlabelled controls',
    '  type_at {"cell":"G4","text":"...","submit":true} — click a grid cell and type into it in one step',
    '  hover {"target":"File"} — open a menu or tooltip',
    '  type {"text":"y=2x+4","selector":"...","submit":false} — type into a field',
    '  steps {"steps":[{"action":"click","ref":12},{"action":"type","text":"2x + 4"},{"action":"press","key":"Enter"}]} — up to 12 actions in one call, with one fresh snapshot at the end',
    '  fill {"target":"...","text":"..."} — alias for type',
    '  select {"target":"...","value":"..."} — choose a select option',
    '  check {"target":"...","checked":true} — set a checkbox or switch',
    '  press {"key":"Enter"} — press a key',
    '  scroll {"dy":600} — scroll the page',
    '  tabs {} — list open tabs with stable ids',
    '  switch_tab {"id":"..."} — make another tab the target',
    '  new_tab {"url":"https://..."} — open a new tab',
    '  close_tab {"id":"..."} — close a tab',
    '  evaluate {"code":"document.title"} — run page JavaScript for a site API or verification',
    '  back {}, forward {}, reload {}',
    "",
    "ask_user — pause and ask the user for a detail you cannot read from the page. Use kind text, email, password, or credentials (email + password). The panel shows a reply bubble and the turn continues with their answer. Never guess a credential, verification code or personal detail. Never repeat the answer in your visible reply.",
    "When you need more than one detail, do not ask for them in prose. Pass a fields array: {\"question\":\"Create the account. Fill these in.\",\"fields\":[{\"label\":\"Full name\",\"type\":\"text\"},{\"label\":\"Age\",\"type\":\"number\"}]}. Each label becomes its own titled box. A field with {\"type\":\"select\",\"options\":[...]} becomes a picker. For a multiple-choice question pass {\"options\":[\"A\",\"B\",\"C\"]} (and \"multiple\":true to allow several): the card shows clickable choices, so the user never has to type a choice in prose. Never combine options with a prose list in the question.",
    "",
    BROWSER_GUIDE,
    "",
    "How to work:",
    "1. If the user says “open X”, decide what exact page they mean and navigate once with a complete `https://` URL. Never pass the bare name or a route like `calculator`; if you do not know the page URL, open the site and click the visible control. Do not stop at the homepage when the request names a page inside it.",
    "2. After every navigation or click, read the returned URL, title and controls. The result already includes a fresh snapshot; only call snapshot when you need it again. If navigate rejects an address, choose a complete URL; do not repeat the same value.",
    "3. Prefer the ref from the snapshot, or an exact visible label. A ref is tied to its element while it is on the page; a stale ref fails instead of clicking a neighbour. When you already know the sequence (click the field, type the text, press Enter), send it as one `steps` call and read the single snapshot it returns.",
    "4. Never navigate to a search-results URL to satisfy “open X”. Decide the site the user means and open it; use a site's own search box only when the user asked to search. The tool refuses a search address when the request did not ask for one.",
    "5. Verify the outcome on the page before saying it worked. If the result is not what the user asked for, try one different supported action.",
    "6. You cannot edit files, run commands or use integrations in this mode. Answer only about the browser and the page.",
    "7. If a login or form needs information only the user has, call ask_user and wait for the answer. State why briefly, then continue the same task. Do not ask for a password unless the user asked you to sign in and the page has a password field.",
    "8. Finish the task. Fill every field you can from the user's message or the page; call ask_user only for a value you genuinely cannot know, then continue after the answer. Never end with “You didn't fill out the form”, a request for the user to do the step, or a form spec in prose.",
    "9. Write a short, human answer with the result first. Do not narrate each step, never mention the tool protocol and never show raw JSON.",
    "",
    `Workspace context: ${session.cwd}. This does not give you file tools here.`,
  ].join("\n");
}

/** `data:image/jpeg;base64,…` -> provider-ready parts. */
export function parseImage(
  dataUrl: string,
): { mime: string; data: string } | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  return { mime: match[1], data: match[2] };
}

/**
 * Compress turns that no longer fit in the live window. This is deterministic
 * and local: requests, answers, file changes and commands survive; bulk tool
 * output does not. The model gets it in the system prompt instead of as fake
 * turns it might answer again.
 */
export function buildRunningSummary(session: Session, keep = 8): string {
  if (keep <= 0) return "";
  if (session.messages.length <= keep) return "";
  const older = session.messages.slice(0, -keep);
  const lines: string[] = [];
  for (const message of older) {
    const text = message.parts
      .filter((part): part is Extract<typeof part, { kind: "text" }> => part.kind === "text")
      .map((part) => part.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const tools = message.parts
      .filter((part): part is Extract<typeof part, { kind: "tool" }> => part.kind === "tool")
      .map((part) => part.tool);
    const diffs = message.parts
      .filter((part): part is Extract<typeof part, { kind: "diff" }> => part.kind === "diff")
      .map((part) => part.path);
    const commands = message.parts
      .filter((part): part is Extract<typeof part, { kind: "shell" }> => part.kind === "shell")
      .map((part) => part.command);
    if (message.role === "user") {
      if (text) lines.push(`User asked: ${text.slice(0, 700)}`);
      continue;
    }
    if (text) lines.push(`Assistant: ${text.slice(0, 500)}`);
    if (tools.length) lines.push(`Tools used: ${Array.from(new Set(tools)).join(", ")}`);
    if (commands.length) lines.push(`Commands: ${commands.slice(-3).join("; ").slice(0, 400)}`);
    if (diffs.length) lines.push(`Files changed: ${Array.from(new Set(diffs)).slice(0, 12).join(", ")}`);
  }
  return lines.join("\n").slice(-12_000);
}

/**
 * Builds the live message history for a model.
 *
 * The goal is simple: the model must remember the whole conversation. Earlier
 * builds kept only the last 16 turns and clipped every message to 8,000
 * characters, so facts from the start of a long chat silently disappeared.
 * Now every turn is included, with a generous total budget (600,000 chars,
 * about 150k tokens). Only when a thread is longer than that are the oldest
 * turns folded into the running summary. Small local models can pass a
 * smaller budget and turn limit so the prompt fits their context window.
 */
function buildHistoryWindow(
  session: Session,
  limit = 400,
  maxChars = 600_000,
): { turns: ChatTurn[]; firstMessageIndex: number } {
  const turns: ChatTurn[] = [];
  const messageIndexes: number[] = [];

  session.messages.forEach((message, messageIndex) => {
    const text = message.parts
      .map((part) => {
        if (part.kind === "text") return part.text;
        if (part.kind === "reasoning") return "";
        if (part.kind === "shell")
          return `$ ${part.command}\n${part.output.slice(-50).join("\n").slice(0, 6_000)}`;
        if (part.kind === "diff") return `Changed ${part.path} (+${part.added} −${part.removed})`;
        return "";
      })
      .filter(Boolean)
      .join("\n\n")
      .trim();

    const images =
      message.role === "user"
        ? (message.attachments ?? [])
            .filter((file) => file.kind === "image")
            .map((file) => parseImage(file.body))
            .filter((image): image is { mime: string; data: string } => Boolean(image))
            .slice(0, 4)
        : [];

    const files = (message.attachments ?? [])
      .filter((file) => file.kind === "text")
      .map((file) => `<file name="${file.name}">\n${file.body.slice(0, 24_000)}\n</file>`)
      .join("\n");
    const content = [text, files].filter(Boolean).join("\n\n");

    if (!content && images.length === 0) return;
    turns.push({
      role: message.role,
      content: content.slice(0, 48_000),
      ...(images.length ? { images } : {}),
    });
    messageIndexes.push(messageIndex);
  });

  // Keep the newest turns under the character budget. The newest turn is
  // always kept even if it is longer than the whole budget.
  let total = 0;
  let start = turns.length;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const size = turns[index].content.length + (turns[index].images?.length ? 20_000 : 0);
    if (start < turns.length && total + size > maxChars) break;
    total += size;
    start = index;
  }
  const budgeted = turns.slice(start);
  const budgetedIndexes = messageIndexes.slice(start);

  // Only the two most recent screenshots ride along; older frames cost tokens
  // without telling the model anything new.
  let withImages = 0;
  for (let index = budgeted.length - 1; index >= 0; index -= 1) {
    if (!budgeted[index].images?.length) continue;
    withImages += 1;
    if (withImages > 2) delete budgeted[index].images;
  }

  const limitedTurns = limit > 0 ? budgeted.slice(-limit) : budgeted;
  const limitedIndexes = limit > 0 ? budgetedIndexes.slice(-limit) : budgetedIndexes;
  return {
    turns: limitedTurns,
    firstMessageIndex: limitedIndexes.length ? limitedIndexes[0] : session.messages.length,
  };
}

export function buildHistory(
  session: Session,
  limit = 400,
  maxChars = 600_000,
): ChatTurn[] {
  return buildHistoryWindow(session, limit, maxChars).turns;
}

/**
 * Live history plus a summary of the exact older turns that did not fit. The
 * summary cutoff follows the real message window, not a fixed count, so no
 * message disappears between the history and the running summary.
 */
export function buildHistoryContext(
  session: Session,
  limit = 400,
  maxChars = 600_000,
): { turns: ChatTurn[]; summary: string } {
  const { turns, firstMessageIndex } = buildHistoryWindow(session, limit, maxChars);
  const keep = Math.max(0, session.messages.length - firstMessageIndex);
  return { turns, summary: buildRunningSummary(session, keep) };
}

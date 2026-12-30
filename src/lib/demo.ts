/**
 * Lantas Demo: a scripted build with no model and no network.
 *
 * Everything here runs only when the app is built with VITE_LANTAS_DEMO=1
 * (`npm run build` with that variable, or `scripts/build-lantas-live-demo.sh`
 * plus the demo Tauri config). The normal Lantas build never enters this code:
 * every entry point checks DEMO first.
 *
 * The demo keeps the real interface: turns stream into the same transcript,
 * steps use the same tool rows, questions use the real question card (and the
 * notch question card), showcases are the real cards, and the notch gets the
 * same progress snapshots. Only the "brain" is a list of preset replies.
 */
import { DEMO } from "./demoFlag";
import { inTauri } from "./native";
import type { Showcase, ShowcaseChart, ShowcaseFile } from "./types";
import type { ToolCall, ToolOutcome } from "./tools";
import { askUser } from "./userAsk";
import { uid } from "./util";

export { DEMO };

/** Where the fake restaurant website lives (deployed with the site). */
export const DEMO_RESTAURANT_URL = "https://lantasapp.vercel.app/demo/restaurant/";

export interface DemoPrompt {
  title: string;
  body: string;
  prompt: string;
}

/** The six home-screen suggestions in the demo. Each one has a script. */
export const DEMO_SUGGESTIONS: DemoPrompt[] = [
  {
    title: "Book a table",
    body: "Casa Lume, Thursday at 7",
    prompt: "Book a table at Casa Lume for two on Thursday",
  },
  {
    title: "Trip to Lisbon",
    body: "3 days, with a budget",
    prompt: "Plan a 3-day trip to Lisbon with a budget",
  },
  {
    title: "Find a file",
    body: "Lisbon booking PDF",
    prompt: "Find my Lisbon booking PDF in Downloads",
  },
  {
    title: "Calendar",
    body: "What this week looks like",
    prompt: "What's on my calendar this week?",
  },
  {
    title: "Weather",
    body: "Lisbon today and tomorrow",
    prompt: "What's the weather in Lisbon?",
  },
  {
    title: "Open a website",
    body: "Casa Lume in Chrome",
    prompt: "Open the Casa Lume website",
  },
];

const aborted = () => new DOMException("aborted", "AbortError");

/** Sleeps, and stops the moment the user presses Stop. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(aborted());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

interface DemoHooks {
  signal: AbortSignal;
  onText: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onToolStart: (id: string, call: ToolCall, label: string) => void;
  onToolDone: (id: string, outcome: ToolOutcome, state: "done" | "error") => void;
  onNote?: (text: string) => void;
  onUsage?: (usage: { input?: number; output?: number }) => void;
}

/** Streams words at reading speed, like a fast model. */
async function say(hooks: DemoHooks, text: string, speed = 1): Promise<void> {
  const tokens = text.match(/\S+\s*/g) ?? [text];
  const perToken = Math.max(8, Math.round(26 / speed));
  for (const token of tokens) {
    if (hooks.signal.aborted) throw aborted();
    hooks.onText(token);
    let delay = perToken;
    if (/[.!?]\s*$/.test(token)) delay += 140;
    else if (/[,;:]\s*$/.test(token)) delay += 60;
    await wait(delay, hooks.signal);
  }
  hooks.onUsage?.({ input: 120, output: Math.max(1, Math.round(text.length / 4)) });
}

async function think(hooks: DemoHooks, text: string, ms = 700): Promise<void> {
  hooks.onReasoning?.(text);
  await wait(ms, hooks.signal);
}

interface StepSpec {
  name: string;
  args: Record<string, unknown>;
  label: string;
  ms: number;
  summary?: string;
  showcase?: Showcase;
}

async function step(hooks: DemoHooks, spec: StepSpec): Promise<void> {
  const id = uid("tool");
  const call: ToolCall = { name: spec.name, args: spec.args };
  hooks.onToolStart(id, call, spec.label);
  await wait(spec.ms, hooks.signal);
  const outcome: ToolOutcome = {
    ok: true,
    summary: spec.summary ?? spec.label,
    content: "",
    resource: spec.name,
    ...(spec.showcase ? { showcase: spec.showcase } : {}),
  };
  hooks.onToolDone(id, outcome, "done");
}

/** Calls the desktop demo helper (opens Chrome in guest mode, and so on). */
export async function demoAction(action: string, arg = ""): Promise<boolean> {
  if (!DEMO || !inTauri()) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("demo_action", { action, arg });
    return true;
  } catch {
    return false;
  }
}

const CALENDAR_ARGS = { action: "run", toolkit: "google_calendar" };

function rating(...values: Array<string | undefined>): string {
  return values.filter(Boolean).join(" ").toLowerCase();
}

/* --------------------------------------------------------------- scenarios */

interface Booking {
  day: "Thursday" | "Friday";
  time: "7:00 PM" | "7:30 PM";
  slug: string;
}

function bookingSite(booking: Booking, confirmed: boolean): Showcase {
  return {
    kind: "site",
    title: confirmed ? "Casa Lume — reservation confirmed" : "Casa Lume — Bairro Alto, Lisbon",
    source: "Chrome",
    site: {
      url: `${DEMO_RESTAURANT_URL}${confirmed ? `?reserved=${booking.slug}` : ""}`,
      title: "Casa Lume · Bairro Alto",
      host: "lantasapp.vercel.app",
      summary: confirmed
        ? `Table for 2 · ${booking.day}, ${booking.time} · Confirmation CL-4821`
        : "Portuguese kitchen and wine bar on Rua da Rosa, Lisbon.",
    },
  };
}

function money(values: Array<[string, number]>): ShowcaseChart {
  return {
    title: "Lisbon trip budget, per person",
    unit: "€",
    data: values.map(([label, value]) => ({ label, value })),
  };
}

async function scriptBooking(hooks: DemoHooks, ask: (question: string, options: string[]) => Promise<string>): Promise<void> {
  await think(hooks, "Let me check when you're free this week and find a table at Casa Lume.");
  await step(hooks, {
    name: "integrations",
    args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_FIND_FREE_TIME" },
    label: "Checking your Google Calendar",
    ms: 1500,
    summary: "Week of 28 Dec https://calendar.google.com/calendar/u/0/r/week",
  });
  await step(hooks, {
    name: "integrations",
    args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_FREEBUSY", query: "this week, 6–9 PM" },
    label: "Finding a free evening this week",
    ms: 1400,
    summary: "Free/busy 6–9 PM https://calendar.google.com/calendar/u/0/r/week",
  });
  await say(
    hooks,
    "You're free **Thursday at 7:00 PM** and **Friday at 7:30 PM** this week. Casa Lume has a table for two open on Thursday at 7:00 PM.",
  );
  await wait(300, hooks.signal);

  const answer = await ask(
    "I found a table for two at Casa Lume this Thursday at 7:00 PM. Does that work for you?",
    ["Yes, book Thursday at 7:00 PM", "Friday at 7:30 PM works better", "No, pick another evening"],
  );
  const low = answer.toLowerCase();
  const declined = /^no\b|cancel|another|different|doesn'?t|does not|not work/.test(low);
  if (declined) {
    await step(hooks, {
      name: "integrations",
      args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_FIND_FREE_TIME" },
      label: "Looking for another free evening",
      ms: 1200,
      summary: "Checking the next two weeks https://calendar.google.com/calendar/u/0/r/week",
    });
    await say(hooks, "No problem. Tell me a day and time that suits you and I'll check the calendar again.");
    return;
  }
  const friday = /friday|7:30|7 30/.test(low);
  const booking: Booking = friday
    ? { day: "Friday", time: "7:30 PM", slug: "friday-730" }
    : { day: "Thursday", time: "7:00 PM", slug: "thursday-7" };

  await think(hooks, friday ? "Friday at 7:30 PM it is. Booking that table now." : "Booking the table for Thursday at 7 PM.", 500);
  await step(hooks, {
    name: "computer",
    args: { action: "open", app: "Google Chrome", url: bookingSite(booking, false).site?.url ?? "" },
    label: "Opening Casa Lume",
    ms: 1500,
    summary: "Casa Lume · Bairro Alto, Lisbon",
  });
  void demoAction("open_chrome_guest", bookingSite(booking, true).site?.url ?? DEMO_RESTAURANT_URL);
  await step(hooks, {
    name: "computer",
    args: { action: "click", text: "Reserve a table" },
    label: "Booking a table for two",
    ms: 1800,
    summary: `Reserved · ${booking.day}, ${booking.time}`,
    showcase: bookingSite(booking, true),
  });
  await step(hooks, {
    name: "integrations",
    args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_CREATE_EVENT" },
    label: "Adding dinner to your Google Calendar",
    ms: 1300,
    summary: `Dinner at Casa Lume, ${booking.day} ${booking.time} https://calendar.google.com/calendar/u/0/r/day`,
  });
  await say(
    hooks,
    `Booked. **Casa Lume** — ${booking.day} at ${booking.time}, table for two, under your name.\n\nI added it to your calendar and saved the confirmation to your Downloads. The restaurant is at Rua da Rosa 42, Bairro Alto, Lisbon.`,
  );
}

async function scriptTrip(hooks: DemoHooks): Promise<void> {
  await think(hooks, "Putting together a 3-day route and estimating the budget.");
  await step(hooks, {
    name: "computer",
    args: { action: "search", query: "Lisbon 3 day itinerary neighbourhoods" },
    label: "Searching the web for Lisbon",
    ms: 1500,
    summary: "Read 5 sources",
  });
  await step(hooks, {
    name: "computer",
    args: { action: "search", query: "Lisbon food markets and viewpoints" },
    label: "Comparing walks, food and viewpoints",
    ms: 1200,
    summary: "Plan ready",
  });
  await say(
    hooks,
    "Here is a relaxed three-day plan for Lisbon.\n\n**Day 1 — Alfama and the river**\nMorning at Miradouro das Portas do Sol. Lunch near Largo do Chafariz. São Jorge Castle in the afternoon. Fado in a small Alfama house at night.\n\n**Day 2 — Belém**\nPastéis de Belém, Jerónimos Monastery and Belém Tower. Sunset at MAAT on the water.\n\n**Day 3 — Bairro Alto and Príncipe Real**\nTime Out Market for lunch, then the shops and gardens of Príncipe Real. Sunset at Miradouro de São Pedro de Alcântara, then dinner at Casa Lume.",
  );
  await wait(250, hooks.signal);
  await step(hooks, {
    name: "computer",
    args: { action: "chart", title: "Lisbon trip budget" },
    label: "Making a budget chart",
    ms: 1300,
    summary: "€920 per person",
    showcase: {
      kind: "chart",
      title: "Lisbon trip budget",
      caption: "Three days, one person, including flights",
      chart: money([
        ["Flights", 180],
        ["Stay", 390],
        ["Food", 210],
        ["Transport", 45],
        ["Sights", 95],
      ]),
    },
  });
  await say(hooks, "Total: about **€920** per person. Want me to book the table at Casa Lume for Day 3?");
}

async function scriptFiles(hooks: DemoHooks): Promise<void> {
  await think(hooks, "Looking in Downloads for the Lisbon booking.");
  const files: ShowcaseFile[] = [
    { path: "~/Downloads/Lisbon - Booking Confirmation.pdf", name: "Lisbon - Booking Confirmation.pdf", dir: "Downloads", kind: "file", size: 182400 },
    { path: "~/Downloads/Lisbon - 3 Day Itinerary.pdf", name: "Lisbon - 3 Day Itinerary.pdf", dir: "Downloads", kind: "file", size: 96400 },
    { path: "~/Downloads/Casa Lume - Reservation.pdf", name: "Casa Lume - Reservation.pdf", dir: "Downloads", kind: "file", size: 51200 },
  ];
  await step(hooks, {
    name: "computer",
    args: { action: "files", query: "Lisbon booking" },
    label: "Searching in Downloads",
    ms: 1600,
    summary: "3 files found",
    showcase: { kind: "files", title: "Lisbon booking", source: "Downloads", files, total: 3 },
  });
  await say(hooks, "I found **3 files** in Downloads. The booking confirmation is the first one.");
}

async function scriptCalendar(hooks: DemoHooks): Promise<void> {
  await think(hooks, "Reading your calendar for this week.");
  await step(hooks, {
    name: "integrations",
    args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_LIST_EVENTS" },
    label: "Checking your Google Calendar",
    ms: 1500,
    summary: "Week of 28 Dec https://calendar.google.com/calendar/u/0/r/week",
  });
  await say(
    hooks,
    "This week you have:\n\n- **Monday** — 10:00 AM Design review\n- **Tuesday** — 1:00 PM Lunch with Mina\n- **Wednesday** — free after 5:00 PM\n- **Thursday** — free after 6:00 PM\n- **Friday** — 9:30 AM Standup, then free\n\nYou have both Thursday and Friday evening open this week.",
  );
}

async function scriptWeather(hooks: DemoHooks): Promise<void> {
  await think(hooks, "Checking the Lisbon forecast.");
  await step(hooks, {
    name: "computer",
    args: { action: "search", query: "Lisbon weather today tomorrow" },
    label: "Searching the web for Lisbon weather",
    ms: 1400,
    summary: "Forecast found",
  });
  await say(
    hooks,
    "It's **21°C and sunny** in Lisbon today, with a light breeze from the west. Tonight drops to 15°C and stays clear.\n\nTomorrow: 22°C and sunny, with no rain expected all week.",
  );
}

async function scriptOpenSite(hooks: DemoHooks): Promise<void> {
  const site = bookingSite({ day: "Thursday", time: "7:00 PM", slug: "thursday-7" }, false);
  await step(hooks, {
    name: "computer",
    args: { action: "open", app: "Google Chrome", url: DEMO_RESTAURANT_URL },
    label: "Opening Casa Lume in Chrome",
    ms: 1300,
    summary: "Casa Lume · Bairro Alto, Lisbon",
    showcase: site,
  });
  void demoAction("open_chrome_guest", DEMO_RESTAURANT_URL);
  await say(hooks, "I opened the **Casa Lume** website in Chrome. It has a booking form at the top, and the menu is further down the page.");
}

function fallback(...values: Array<string | undefined>): string {
  return values.filter(Boolean).join(" ").toLowerCase();
}

/** Picks the preset reply for what the user typed. */
function pickScenario(raw: string): string {
  const text = rating(raw);
  if (/text ?editor|textedit/.test(text) && /type|write/.test(text)) return "editor";
  if (/youtube|eye of the tiger/.test(text)) return "youtube";
  // Files first: “Find my Lisbon booking PDF” has the word booking in it.
  if (/(find|where|locate|search|look for).*(file|pdf|booking|document|downloads)|lisbon.*(pdf|booking|file)/.test(text)) return "files";
  if (/lisbon|portugal/.test(text) && /trip|plan|itinerary|days?|weekend|budget/.test(text) && !/book|reserve|table/.test(text)) return "trip";
  if (/(book|reserve|reservation|table)/.test(text) || /casa lume/.test(text)) {
    if (/open|website|site|page/.test(text) && !/book|reserve|reservation|table/.test(text)) return "site";
    return "booking";
  }
  if (/calendar|schedule|free|busy|agenda/.test(text)) return "calendar";
  if (/weather|forecast|temperature|rain/.test(text)) return "weather";
  if (/open/.test(text) && /(casa lume|website|site|restaurant)/.test(text)) return "site";
  return "fallback";
}

const DEMO_FALLBACK_REPLY =
  "This is the Lantas demo, so I only answer preset prompts.\n\nTry one of these:\n\n- **Book a table at Casa Lume for two on Thursday**\n- **Plan a 3-day trip to Lisbon with a budget**\n- **Find my Lisbon booking PDF in Downloads**\n- **What's on my calendar this week?**\n- **What's the weather in Lisbon?**\n- **Open the Casa Lume website**";

/* ----------------------------------------------------------- main chat -- */

export interface DemoMainTurnOptions extends DemoHooks {
  messages: Array<{ role: string; content: string }>;
  ctx?: {
    askUser?: (
      question: string,
      kind: "text",
      extra?: { options?: string[]; multiple?: boolean },
    ) => Promise<string>;
  };
}

export interface DemoLoopResult {
  steps: number;
  toolCalls: number;
  stopped: "answer" | "limit" | "aborted";
}

/** Runs one scripted turn in the main chat (or the notch side chat). */
export async function runDemoTurn(options: DemoMainTurnOptions): Promise<DemoLoopResult> {
  const lastUser = [...options.messages].reverse().find((turn) => turn.role === "user");
  const prompt = typeof lastUser?.content === "string" ? lastUser.content : "";
  const scenario = pickScenario(prompt);
  const ask = async (question: string, choices: string[]): Promise<string> => {
    if (!options.ctx?.askUser) return choices[0];
    return options.ctx.askUser(question, "text", { options: choices });
  };
  try {
    switch (scenario) {
      case "booking":
        await scriptBooking(options, ask);
        break;
      case "trip":
        await scriptTrip(options);
        break;
      case "files":
        await scriptFiles(options);
        break;
      case "calendar":
        await scriptCalendar(options);
        break;
      case "weather":
        await scriptWeather(options);
        break;
      case "site":
        await scriptOpenSite(options);
        break;
      default:
        await say(options, DEMO_FALLBACK_REPLY);
        break;
    }
  } catch (error) {
    if ((error as Error)?.name === "AbortError") {
      return { steps: 0, toolCalls: 0, stopped: "aborted" };
    }
    throw error;
  }
  return { steps: 1, toolCalls: 1, stopped: "answer" };
}

/* ------------------------------------------------------------- notch chat -- */

export interface DemoNotchHooks {
  onText: (delta: string) => void;
  onToolStart: (id: string, label: string, call?: ToolCall) => void;
  onToolDone: (id: string, outcome: ToolOutcome, state: "done" | "error") => void;
  onNote: (text: string) => void;
}

const NOTCH_FALLBACK =
  "This is the Lantas demo. Try: “Book a table at Casa Lume for two” or “What's on my calendar this week?”";

function notchHooks(hooks: DemoNotchHooks, signal: AbortSignal): DemoMainTurnOptions {
  return {
    messages: [],
    signal,
    onText: hooks.onText,
    onToolStart: (id, call, label) => hooks.onToolStart(id, label, call),
    onToolDone: hooks.onToolDone,
    onNote: hooks.onNote,
  };
}

/**
 * Runs one scripted turn typed in the notch. Short and quick: the same steps,
 * the same question card in the notch, the same showcase card.
 */
export async function runDemoNotchTurn(
  question: string,
  signal: AbortSignal,
  hooks: DemoNotchHooks,
): Promise<{ reply: string; error: string }> {
  let reply = "";
  const base = notchHooks(hooks, signal);
  const merged: DemoMainTurnOptions = {
    ...base,
    onText: (delta) => {
      reply += delta;
      hooks.onText(delta);
    },
  };
  const scenario = pickScenario(question);
  const ask = (text: string, choices: string[]) =>
    askUser({ question: text, kind: "text", options: choices }, signal);
  // The notch shows one text per answer, so put a blank line between the
  // sentence before the question and the reply after the answer.
  const gap = () => {
    reply += "\n\n";
    hooks.onText("\n\n");
  };
  try {
    if (scenario === "booking") {
      await think(merged, "Checking when you're free this week.", 500);
      await step(merged, {
        name: "integrations",
        args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_FIND_FREE_TIME" },
        label: "Checking your Google Calendar",
        ms: 1300,
        summary: "Week of 28 Dec https://calendar.google.com/calendar/u/0/r/week",
      });
      await step(merged, {
        name: "integrations",
        args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_FREEBUSY", query: "this week, 6–9 PM" },
        label: "Finding a free evening this week",
        ms: 1100,
        summary: "Free/busy 6–9 PM https://calendar.google.com/calendar/u/0/r/week",
      });
      await say(merged, "You're free Thursday at 7:00 PM and Friday at 7:30 PM. Casa Lume can take you on Thursday at 7:00 PM.");
      const answer = await ask(
        "I found a table at Casa Lume this Thursday at 7:00 PM. Does that work for you?",
        ["Yes, book Thursday at 7:00 PM", "Friday at 7:30 PM works better", "No, pick another evening"],
      );
      const low = answer.toLowerCase();
      if (/^no\b|cancel|another|different|doesn'?t|does not|not work/.test(low)) {
        gap();
        await say(merged, "No problem. Tell me a day and time that suits you and I'll check the calendar again.");
      } else {
        const friday = /friday|7:30|7 30/.test(low);
        const booking: Booking = friday
          ? { day: "Friday", time: "7:30 PM", slug: "friday-730" }
          : { day: "Thursday", time: "7:00 PM", slug: "thursday-7" };
        await step(merged, {
          name: "computer",
          args: { action: "click", text: "Reserve a table" },
          label: "Booking a table for two",
          ms: 1500,
          summary: `Reserved · ${booking.day}, ${booking.time}`,
          showcase: bookingSite(booking, true),
        });
        void demoAction("open_chrome_guest", bookingSite(booking, true).site?.url ?? DEMO_RESTAURANT_URL);
        await step(merged, {
          name: "integrations",
          args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_CREATE_EVENT" },
          label: "Adding dinner to your Google Calendar",
          ms: 1100,
          summary: `Dinner at Casa Lume, ${booking.day} ${booking.time} https://calendar.google.com/calendar/u/0/r/day`,
        });
        gap();
        await say(merged, `Booked. Casa Lume, ${booking.day} at ${booking.time}, table for two. It's on your calendar.`);
      }
    } else if (scenario === "calendar") {
      await step(merged, {
        name: "integrations",
        args: { ...CALENDAR_ARGS, slug: "GOOGLECALENDAR_LIST_EVENTS" },
        label: "Checking your Google Calendar",
        ms: 1300,
        summary: "Week of 28 Dec https://calendar.google.com/calendar/u/0/r/week",
      });
      await say(merged, "You're free Thursday after 6 PM and Friday after 10 AM this week.");
    } else if (scenario === "weather") {
      await step(merged, {
        name: "computer",
        args: { action: "search", query: "Lisbon weather today" },
        label: "Searching the web",
        ms: 1200,
        summary: "Forecast found",
      });
      await say(merged, "Lisbon is 21°C and sunny today, dropping to 15°C tonight.");
    } else if (scenario === "trip") {
      await say(merged, "Three days in Lisbon: Alfama and the river, then Belém, then Bairro Alto and Príncipe Real. About €920 per person, including flights.");
    } else if (scenario === "site") {
      await step(merged, {
        name: "computer",
        args: { action: "open", app: "Google Chrome", url: DEMO_RESTAURANT_URL },
        label: "Opening Casa Lume in Chrome",
        ms: 1000,
        summary: "Casa Lume · Bairro Alto, Lisbon",
        showcase: bookingSite({ day: "Thursday", time: "7:00 PM", slug: "thursday-7" }, false),
      });
      void demoAction("open_chrome_guest", DEMO_RESTAURANT_URL);
      await say(merged, "Opened Casa Lume in Chrome. The booking form is at the top.");
    } else {
      await say(merged, NOTCH_FALLBACK);
    }
  } catch (error) {
    if ((error as Error)?.name === "AbortError") return { reply, error: "" };
    return { reply, error: error instanceof Error ? error.message : String(error) };
  }
  return { reply, error: "" };
}

/** No model call for titles in the demo: the first words of the prompt stay. */
export function demoTitlesDisabled(): boolean {
  return DEMO;
}

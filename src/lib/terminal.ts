import { inTauri } from "./native";

export interface TerminalLineEvent {
  id: string;
  stream: "stdout" | "stderr";
  line: string;
}

export interface TerminalExitEvent {
  id: string;
  code: number | null;
}

async function invoke<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!inTauri()) throw new Error("The terminal runs in the desktop app.");
  const { invoke: call } = await import("@tauri-apps/api/core");
  return call<T>(name, args);
}

export async function terminalStart(id: string, cwd: string, command: string) {
  await invoke("terminal_start", { id, cwd, command });
}

export async function terminalShell(id: string, cwd: string) {
  await invoke("terminal_shell", { id, cwd });
}

export async function terminalCli(id: string, cwd: string) {
  await invoke("terminal_cli", { id, cwd });
}

/**
 * Puts `lantas` on the PATH so the CLI can be started from any terminal.
 * Returns the line the panel shows, e.g. what was installed and where.
 */
export async function installCliCommand(): Promise<string> {
  return invoke<string>("install_cli_command", {});
}

/** Opens the user's own Terminal.app in this folder. */
export async function openExternalTerminal(cwd: string) {
  await invoke("open_external_terminal", { cwd });
}

/** One provider the CLI can talk to, taken from the app's own settings. */
interface CliProvider {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
}

/**
 * The provider the app is using, read from the saved app state. Without it the
 * CLI starts with no key at all and ends instead of showing a chat, which
 * looked like "the CLI does not open".
 */
function savedCliProvider(): CliProvider | null {
  try {
    const raw = localStorage.getItem("lantas.app.v2");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      settings?: {
        defaultProvider?: string;
        defaultModel?: string;
        providers?: Record<string, { apiKey?: string; baseUrl?: string }>;
      };
    };
    const settings = parsed.settings;
    if (!settings) return null;
    const provider = settings.defaultProvider?.trim();
    if (!provider) return null;
    const config = settings.providers?.[provider];
    return {
      provider,
      model: settings.defaultModel ?? "",
      apiKey: config?.apiKey ?? "",
      baseUrl: config?.baseUrl ?? "",
    };
  } catch {
    return null;
  }
}

/** Opens Terminal.app already running the Lantas CLI in this folder. */
export async function openCliInTerminal(cwd: string) {
  // The CLI and the app share ~/.lantas/config.json. Writing the active
  // provider there first is what makes the Terminal window a real chat.
  const provider = savedCliProvider();
  if (provider) {
    try {
      await invoke("sync_cli_config", { ...provider });
    } catch {
      /* an older build: the CLI still opens with its own saved config */
    }
  }
  await invoke("open_cli_terminal", { cwd });
}

export async function terminalWrite(id: string, data: string) {
  await invoke("terminal_write", { id, data });
}

export async function terminalStop(id: string) {
  await invoke("terminal_stop", { id });
}

export async function onTerminalOutput(
  handler: (event: TerminalLineEvent) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<TerminalLineEvent>("terminal-output", (event) =>
    handler(event.payload),
  );
  return unlisten;
}

export async function onTerminalExit(
  handler: (event: TerminalExitEvent) => void,
): Promise<() => void> {
  if (!inTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<TerminalExitEvent>("terminal-exit", (event) =>
    handler(event.payload),
  );
  return unlisten;
}

export interface TerminalRunResult {
  code: number | null;
  output: string[];
  timedOut: boolean;
}

/**
 * Runs one command to completion for the assistant, collecting both streams.
 * The listener is installed before the process starts, so even a command that
 * exits immediately cannot race its own output.
 */
export async function runTerminalCommand(
  cwd: string,
  command: string,
  timeoutMs = 120_000,
  onLine?: (line: string) => void,
): Promise<TerminalRunResult> {
  if (!inTauri()) throw new Error("The terminal runs in the desktop app.");
  const id = `exec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const output: string[] = [];
  let finish: (code: number | null) => void = () => {};
  const exited = new Promise<number | null>((resolve) => {
    finish = resolve;
  });

  const offOutput = await onTerminalOutput((event) => {
    if (event.id !== id) return;
    const line = `${event.stream === "stderr" ? "[stderr] " : ""}${stripAnsi(event.line)}`;
    output.push(line);
    onLine?.(line);
  });
  const offExit = await onTerminalExit((event) => {
    if (event.id === id) finish(event.code);
  });

  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    finish(null);
    void terminalStop(id).catch(() => {});
  }, timeoutMs);

  try {
    await terminalStart(id, cwd, command);
    const code = await exited;
    return { code: timedOut ? null : code, output, timedOut };
  } finally {
    window.clearTimeout(timer);
    offOutput();
    offExit();
  }
}

/** ANSI is useful in a real terminal and noise in a text panel. */
export function stripAnsi(value: string) {
  return value.replace(
    // eslint-disable-next-line no-control-regex
    /\u001b\[[0-?]*[ -/]*[@-~]/g,
    "",
  );
}

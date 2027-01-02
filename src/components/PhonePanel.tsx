import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../lib/native";
import { Icon } from "./Icons";

const JOB_KEY = "lantas.phone.job.v1";
const CODE_KEY = "lantas.phone.code.v1";

interface BgPoll {
  id: string;
  running: boolean;
  code: number | null;
  output: string;
}

/** Reads a text file through the native command, or returns an empty string. */
async function readText(path: string): Promise<string> {
  try {
    const raw = await invoke<string>("file_read", { path, limit: 200_000 });
    const parsed = JSON.parse(raw) as { text?: string };
    return typeof parsed.text === "string" ? parsed.text : "";
  } catch {
    return "";
  }
}

/** The 6-digit code is stored in the app data folder, so it survives restarts. */
async function readPairingCode(): Promise<string> {
  const files = [
    "~/Library/Application Support/Lantas/phone-sync.json",
    "~/.local/share/Lantas/phone-sync.json",
  ];
  for (const file of files) {
    const text = await readText(file);
    if (!text) continue;
    try {
      const data = JSON.parse(text) as { pairingCode?: string };
      if (typeof data.pairingCode === "string" && /^\d{6}$/.test(data.pairingCode)) {
        return data.pairingCode;
      }
    } catch {
      /* keep looking */
    }
  }
  return "";
}

/** Finds the bundled phone server script, in a built app or in development. */
async function findServerScript(): Promise<string> {
  try {
    const pathModule = await import("@tauri-apps/api/path");
    const resolve = (pathModule as unknown as { resolveResource?: (name: string) => Promise<string> })
      .resolveResource;
    if (typeof resolve === "function") {
      for (const name of [
        "phone-server.mjs",
        "scripts/phone-server.mjs",
        "_up_/scripts/phone-server.mjs",
        "../scripts/phone-server.mjs",
      ]) {
        try {
          const resolved = await resolve(name);
          if (!resolved) continue;
          const text = await readText(resolved);
          if (text.includes("Lantas phone server")) return resolved;
        } catch {
          /* try the next candidate */
        }
      }
    }
  } catch {
    /* path helpers are unavailable outside the desktop app */
  }
  return "";
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function parseServerOutput(output: string): { code: string; addresses: string[]; alreadyRunning: boolean } {
  const codeMatch = /Pairing code:\s+(\d{6})/.exec(output);
  const addresses = Array.from(new Set(output.match(/http:\/\/[0-9.]+:\d+/g) ?? []));
  return {
    code: codeMatch ? codeMatch[1] : "",
    addresses,
    alreadyRunning: /already in use|EADDRINUSE/i.test(output),
  };
}

/**
 * Settings → Phone. Starts the phone server with one click, shows the pairing
 * code and Wi-Fi address, and checks the Android tools for mobile control.
 */
export function PhonePanel() {
  const [jobId, setJobId] = useState<string>(() => {
    try {
      return localStorage.getItem(JOB_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string>(() => {
    try {
      return localStorage.getItem(CODE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [addresses, setAddresses] = useState<string[]>([]);
  const [paired, setPaired] = useState(0);
  const [alreadyRunning, setAlreadyRunning] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adbText, setAdbText] = useState("");
  const [adbBusy, setAdbBusy] = useState(false);
  const jobRef = useRef(jobId);
  jobRef.current = jobId;

  const applyOutput = useCallback((output: string) => {
    const parsed = parseServerOutput(output);
    if (parsed.code) {
      setCode(parsed.code);
      try {
        localStorage.setItem(CODE_KEY, parsed.code);
      } catch {
        /* storage is optional */
      }
    }
    if (parsed.addresses.length) setAddresses(parsed.addresses);
    setAlreadyRunning(parsed.alreadyRunning);
    const count = /(\d+) paired phones? saved/.exec(output);
    if (count) setPaired(Number(count[1]));
  }, []);

  const poll = useCallback(
    async (id: string): Promise<BgPoll | null> => {
      try {
        const raw = await invoke<string>("shell_bg_poll", { id, maxChars: 8000 });
        const data = JSON.parse(raw) as BgPoll;
        applyOutput(data.output || "");
        setRunning(Boolean(data.running));
        return data;
      } catch {
        setRunning(false);
        setJobId("");
        jobRef.current = "";
        try {
          localStorage.removeItem(JOB_KEY);
        } catch {
          /* ignore */
        }
        return null;
      }
    },
    [applyOutput],
  );

  useEffect(() => {
    if (!inTauri()) return;
    let cancelled = false;
    void (async () => {
      const stored = await readPairingCode();
      if (!cancelled && stored) {
        setCode((current) => {
          if (current && current !== stored) {
            try {
              localStorage.setItem(CODE_KEY, stored);
            } catch {
              /* ignore */
            }
          }
          return stored;
        });
      }
    })();
    const existing = jobRef.current;
    if (existing) {
      void poll(existing);
      const timer = window.setInterval(() => void poll(existing), 3000);
      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [poll, jobId]);

  const stop = async () => {
    if (!jobId) return;
    setBusy(true);
    try {
      await invoke<string>("shell_bg_kill", { id: jobId });
    } catch {
      /* the job may already be gone */
    }
    setRunning(false);
    setJobId("");
    jobRef.current = "";
    try {
      localStorage.removeItem(JOB_KEY);
    } catch {
      /* ignore */
    }
    setBusy(false);
  };

  const start = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const script = await findServerScript();
      if (!script) {
        setError(
          "The phone server script is missing from this build. Update the desktop app, or start it from the project with: node scripts/phone-server.mjs",
        );
        return;
      }
      // A GUI app starts with a short PATH. Find node the way a login shell
      // would (Homebrew, nvm, the official installer), then start the server.
      let node = "node";
      try {
        const probe = JSON.parse(
          await invoke<string>("shell_run", {
            command: "command -v node 2>/dev/null || true",
            cwd: null,
            timeoutMs: 8_000,
          }),
        ) as { output?: string };
        const found = (probe.output || "")
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.startsWith("/") && /(^|\/)node(\.exe)?$/.test(line));
        if (found) node = found;
      } catch {
        /* keep plain node; the error below explains if it is missing */
      }
      const raw = await invoke<string>("shell_bg_start", {
        command: `${shellQuote(node)} ${shellQuote(script)}`,
        cwd: null,
      });
      const parsed = JSON.parse(raw) as { id?: string };
      if (!parsed?.id) {
        setError("The phone server did not start.");
        return;
      }
      setJobId(parsed.id);
      jobRef.current = parsed.id;
      try {
        localStorage.setItem(JOB_KEY, parsed.id);
      } catch {
        /* ignore */
      }
      setRunning(true);
      await new Promise((resolve) => window.setTimeout(resolve, 1400));
      if (jobRef.current === parsed.id) {
        const result = await poll(parsed.id);
        if (result && !result.output.trim() && !result.running) {
          setError("The phone server stopped at once. Check that Node.js is installed on this computer.");
        } else if (result && /already in use/i.test(result.output)) {
          setNotice(
            "A phone server is already running on this computer, so the pairing code below is still valid.",
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const checkAdb = async () => {
    setAdbBusy(true);
    setAdbText("");
    try {
      const raw = await invoke<string>("shell_run", {
        command:
          'export PATH="$PATH:$HOME/Library/Android/sdk/platform-tools:$HOME/Android/Sdk/platform-tools:/opt/homebrew/bin:/usr/local/bin"; adb devices -l',
        cwd: null,
        timeoutMs: 10_000,
      });
      const parsed = JSON.parse(raw) as { output?: string; code?: number | null };
      const output = (parsed.output || "").trim();
      if (!output || /command not found/i.test(output)) {
        setAdbText(
          "Android platform tools (adb) were not found. Install them, then connect the phone with USB debugging or Wireless debugging.",
        );
      } else {
        const connected = /\bdevice\b/.test(output.replace(/List of devices attached/, ""));
        setAdbText(connected ? `Phone connected.\n${output}` : `${output}\nNo phone is connected yet.`);
      }
    } catch (err) {
      setAdbText(err instanceof Error ? err.message : String(err));
    } finally {
      setAdbBusy(false);
    }
  };

  const desktop = inTauri();

  return (
    <section className="settings-section glass-settings">
      <header className="settings-head">
        <div>
          <h2>Phone</h2>
          <p className="settings-lede">
            Connect Lantas on your Android phone to this computer. No terminal. The phone gets your chats,
            projects, skills, MCP servers and settings, and your local models run on the phone.
          </p>
        </div>
      </header>

      {!desktop ? (
        <p className="page-note">Starting the phone server works in the desktop app.</p>
      ) : (
        <div className="gh-connect">
          <div className="gh-connect-actions" style={{ alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className={`status-dot ${running ? "is-ok" : ""}`} />
            <strong>
              {running
                ? "Phone server is running"
                : alreadyRunning
                  ? "Phone server is already running"
                  : jobId
                    ? "Phone server is stopped"
                    : "Phone server is off"}
            </strong>
            <button
              type="button"
              className="button-primary"
              onClick={() => void start()}
              disabled={busy || running}
            >
              <Icon name="play" size={13} />
              <span>{busy ? "Starting…" : running ? "Running" : "Start phone server"}</span>
            </button>
            {running && (
              <button type="button" className="button-quiet" onClick={() => void stop()} disabled={busy}>
                Stop
              </button>
            )}
            {!running && jobId && (
              <button type="button" className="button-quiet" onClick={() => void poll(jobId)} disabled={busy}>
                Check again
              </button>
            )}
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 22,
              alignItems: "center",
              marginTop: 16,
              padding: "14px 16px",
              border: "1px solid var(--line, rgba(255,255,255,0.1))",
              borderRadius: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 12, opacity: 0.65, marginBottom: 4 }}>Pairing code</div>
              <div className="mono" style={{ fontSize: 34, fontWeight: 700, letterSpacing: "0.28em" }}>
                {code ? code.replace(/(\d{3})(\d{3})/, "$1 $2") : "— — —"}
              </div>
              <div style={{ fontSize: 12, opacity: 0.6, marginTop: 4 }}>
                {code
                  ? "Type this code in the phone app. It stays the same."
                  : "Start the phone server to see the code."}
              </div>
            </div>
            <div style={{ minWidth: 220 }}>
              <div style={{ fontSize: 12, opacity: 0.65, marginBottom: 4 }}>This computer's address</div>
              {addresses.length ? (
                addresses.map((address) => (
                  <div key={address} className="mono" style={{ fontSize: 13.5 }}>
                    {address}
                  </div>
                ))
              ) : (
                <div className="mono" style={{ fontSize: 13.5, opacity: 0.6 }}>
                  Shown when the server starts
                </div>
              )}
              {paired > 0 && (
                <div style={{ fontSize: 12, opacity: 0.65, marginTop: 6 }}>
                  {paired} phone{paired === 1 ? "" : "s"} already paired
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {error && <p className="status-line is-error">{error}</p>}
      {notice && !error && <p className="page-note">{notice}</p>}

      <div style={{ marginTop: 18 }}>
        <h3 style={{ fontSize: 13.5, margin: "0 0 8px" }}>How to connect</h3>
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.75, fontSize: 13.5 }}>
          <li>Tap Start phone server above. Keep the window open while you use the phone.</li>
          <li>
            On the phone, open Lantas → Settings → Computer → Find my computer, then pick this computer.
          </li>
          <li>Type the 6-digit pairing code and tap Pair &amp; sync.</li>
          <li>
            If the phone cannot find the computer, type one of the addresses shown above into the Server
            address box on the phone.
          </li>
        </ol>
      </div>

      <div style={{ marginTop: 18 }}>
        <h3 style={{ fontSize: 13.5, margin: "0 0 8px" }}>What works after pairing</h3>
        <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.75, fontSize: 13.5 }}>
          <li>
            <strong>Local models on the phone:</strong> Lantas Local, Ollama and LM Studio models appear in the
            phone's model picker under “This computer”. Start a model here first, then tap Refresh computer
            models on the phone.
          </li>
          <li>
            <strong>Chats, projects, skills, MCP servers and settings</strong> sync both ways whenever the
            computer is reachable.
          </li>
          <li>
            <strong>Remote MCP servers</strong> from this computer and from the phone run through the computer
            link. Local command MCP servers stay in the desktop app.
          </li>
          <li>
            <strong>Mobile control:</strong> the phone assistant can read the phone screen, tap, type, swipe
            and press volume or media keys. This needs Android platform tools (adb) on this computer and the
            phone connected with USB debugging or Wireless debugging. Mobile control follows OpenPhoneUse
            (MIT).
          </li>
        </ul>
      </div>

      <div style={{ marginTop: 18 }}>
        <h3 style={{ fontSize: 13.5, margin: "0 0 8px" }}>Android tools for mobile control</h3>
        <p className="page-note" style={{ marginTop: 0 }}>
          Connect the phone with a USB cable and turn on USB debugging in Developer options, or turn on
          Wireless debugging (Android 11+) and pair it with this computer using adb. Keep the same Wi-Fi for
          wireless debugging.
        </p>
        <div className="gh-connect-actions" style={{ alignItems: "center", gap: 10 }}>
          <button
            type="button"
            className="button-quiet"
            onClick={() => void checkAdb()}
            disabled={!desktop || adbBusy}
          >
            {adbBusy ? "Checking…" : "Check Android tools"}
          </button>
          <a
            className="text-button"
            href="https://github.com/joungminsung/OpenPhoneUse"
            target="_blank"
            rel="noreferrer"
          >
            OpenPhoneUse on GitHub
          </a>
        </div>
        {adbText && (
          <pre
            className="mono"
            style={{
              marginTop: 10,
              padding: "10px 12px",
              borderRadius: 10,
              background: "rgba(255,255,255,0.04)",
              fontSize: 12,
              whiteSpace: "pre-wrap",
              lineHeight: 1.55,
            }}
          >
            {adbText}
          </pre>
        )}
      </div>
    </section>
  );
}

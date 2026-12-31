import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { NotchChat } from "./components/NotchChat";
import { ScreenOverlay } from "./components/ScreenOverlay";
import { RegionPicker } from "./components/RegionPicker";
import { BitsLab } from "./components/BitsLab";
import { LantasProvider } from "./lib/store";
import { inTauri } from "./lib/native";
import { clearEverything } from "./lib/wipe";
import { initWindowActivity } from "./lib/windowActivity";
import "./styles.css";
// Legacy component sheet: it is a base, so the system and the later layers
// below can override it. Imported last, it painted the chat thread black in
// both themes.
import "./styles-reui.css";
import "./styles-el.css";
import "./styles-skills.css";
import "./styles-studio.css";
import "./styles-activity.css";
import "./styles-chat.css";
import "./styles-intelligent.css";
import "./styles-permissions.css";
import "./styles-polish.css";
import "./styles-screen.css";
import "./styles-clean.css";
import "./styles-surface.css";
import "./styles-compare.css";
import "./styles-mascot.css";
import "./styles-notch.css";
import "./styles-notch2.css";
import "./styles-notch-boring.css";
// Last: the system owns the tokens and the primitives. See docs/DESIGN.md.
import "./styles-system.css";
import "./styles-market.css";
// 2026 layer: motion, onboarding pages and the settings finish.
import "./styles-2026.css";
import "./openmausbot-theme.css";
import "./styles-maus.css";
import "./styles-tools.css";
// Preview extensions panel and viewers.
import "./styles-preview-ext.css";
// Voice chat glyph stage and Agent teams, loaded after the themes.
import "./styles-voice-call.css";
// assistant-ui element styles (scoped to the assistant-ui components).
import "./components/assistant-ui/assistant-ui.css";
// Last: user and chat UI customisation (shape, icons, wallpaper, themes).
import "./styles-custom.css";

const params = new URLSearchParams(window.location.search);

// The transparent pointing layer is its own window; it renders nothing but a
// canvas and never mounts the app, so it cannot capture or send anything.
const overlay =
  (window as unknown as { __lantasOverlay?: boolean }).__lantasOverlay === true ||
  params.get("overlay") === "1";

// The interactive region picker is another small native window. It only
// draws the selection box and sends the chosen rectangle back to main.
const picker =
  (window as unknown as { __lantasPicker?: boolean }).__lantasPicker === true ||
  params.get("picker") === "1";

// The chat is a second window at the right edge of the screen. It takes a
// query parameter so the UI can be reviewed in a browser, with a mock desktop
// behind it. The notch itself is the real Boring Notch app, not a webview.
const notchChat =
  (window as unknown as { __lantasNotchChat?: boolean }).__lantasNotchChat === true ||
  params.get("notch") === "chat";
const notchDemo = notchChat && !inTauri();

if (notchChat) {
  document.documentElement.classList.add("is-notch-chat");
  if (notchDemo) document.documentElement.classList.add("is-notch-chat-demo");
}

// Pause cosmetic animation while Lantas is in the background so other apps
// keep their speed. See lib/windowActivity.ts.
initWindowActivity();

const root = createRoot(document.getElementById("root")!);

function renderApp() {
  root.render(
    <StrictMode>
      {notchChat ? (
        <LantasProvider>
          <NotchChat />
        </LantasProvider>
      ) : picker ? (
        <RegionPicker />
      ) : overlay ? (
        <ScreenOverlay />
      ) : params.get("lab") === "bits" ? (
        <BitsLab />
      ) : (
        <LantasProvider>
          <App />
        </LantasProvider>
      )}
    </StrictMode>,
  );
}

// One clean start after an update: the native side flags old Lantas data,
// this window clears its browser storage, then the native command removes the
// rest on disk and restarts the app.
async function boot() {
  const mainWindow = !notchChat && !picker && !overlay && params.get("lab") !== "bits";
  if (mainWindow && inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const pending = await invoke<boolean>("fresh_reset_pending");
      if (pending) {
        root.render(
          <div
            style={{
              display: "flex",
              minHeight: "100vh",
              alignItems: "center",
              justifyContent: "center",
              flexDirection: "column",
              gap: 8,
              background: "#0b0b0a",
              color: "#f4f4f2",
              fontFamily: "system-ui, sans-serif",
            }}
          >
            <strong style={{ fontSize: 16 }}>Starting fresh…</strong>
            <span style={{ fontSize: 13, opacity: 0.65 }}>
              Removing old Lantas data on this computer. Lantas will open again by itself.
            </span>
          </div>,
        );
        const result = await clearEverything();
        // If the native command could not restart the app, reload instead of
        // leaving the page on the message.
        if (result.warning) window.location.reload();
        return;
      }
    } catch {
      // Older builds and the web preview have no reset flag: open normally.
    }
  }
  renderApp();
}

void boot();

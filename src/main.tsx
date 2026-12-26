import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { NotchChat } from "./components/NotchChat";
import { ScreenOverlay } from "./components/ScreenOverlay";
import { RegionPicker } from "./components/RegionPicker";
import { BitsLab } from "./components/BitsLab";
import { LantasProvider } from "./lib/store";
import { inTauri } from "./lib/native";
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
// Pixel theme: Nothing-UI tokens and rules, loaded last so it wins.
import "./styles-pixel.css";
// Voice chat glyph stage and Agent teams, loaded after the themes.
import "./styles-voice-call.css";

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

createRoot(document.getElementById("root")!).render(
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

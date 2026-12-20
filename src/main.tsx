import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { NotchChat } from "./components/NotchChat";
import { LantasLiveWindow } from "./components/LantasLive";
import { ScreenOverlay } from "./components/ScreenOverlay";
import { ScreenShare } from "./components/ScreenShare";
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
import "./styles-ide.css";
import "./styles-workbench.css";
import "./styles-studio.css";
import "./styles-activity.css";
import "./styles-chat.css";
import "./styles-code.css";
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
import "./styles-live.css";
// Last: the system owns the tokens and the primitives. See docs/DESIGN.md.
import "./styles-system.css";
// Code mode reads the system through its own scoped layer, loaded after it.
import "./styles-ide-system.css";
import "./styles-market.css";

const params = new URLSearchParams(window.location.search);

// The transparent pointing layer is its own window; it renders nothing but a
// canvas and never mounts the app, so it cannot capture or send anything.
const overlay =
  (window as unknown as { __lantasOverlay?: boolean }).__lantasOverlay === true ||
  params.get("overlay") === "1";

// The screen assistant is a small transparent window, not the app with a card
// on top. It gets its own root so the main layout never renders behind it.
const screenAssistant =
  (window as unknown as { __lantasScreen?: boolean }).__lantasScreen === true;
if (screenAssistant) document.documentElement.classList.add("is-screen-popup");

// Lantas Live is its own window: the voice and screen agent (Freefall's
// computer control), renamed and kept as a separate surface beside the notch.
const lantasLive =
  (window as unknown as { __lantasLive?: boolean }).__lantasLive === true ||
  params.get("live") === "1";
if (lantasLive) document.documentElement.classList.add("is-live");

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
    {lantasLive ? (
      <LantasProvider>
        <LantasLiveWindow />
      </LantasProvider>
    ) : notchChat ? (
      <LantasProvider>
        <NotchChat />
      </LantasProvider>
    ) : screenAssistant ? (
      <LantasProvider>
        <ScreenShare standalone />
      </LantasProvider>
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

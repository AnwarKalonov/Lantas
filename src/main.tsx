import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { NotchApp } from "./components/NotchApp";
import { NotchChat } from "./components/NotchChat";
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
import "./styles-notch-coucou.css";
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

// The notch is a second window hugging the camera housing; its chat is a third
// one at the right edge. Both take a query parameter so the UI can be reviewed
// in a browser, with a mock desktop behind it.
const notch =
  (window as unknown as { __lantasNotch?: boolean }).__lantasNotch === true ||
  params.get("notch") === "1";
const notchChat =
  (window as unknown as { __lantasNotchChat?: boolean }).__lantasNotchChat === true ||
  params.get("notch") === "chat";
const notchDemo = (notch || notchChat) && !inTauri();

if (notch) {
  document.documentElement.classList.add("is-notch");
  if (notchDemo) document.documentElement.classList.add("is-notch-demo");
}
if (notchChat) {
  document.documentElement.classList.add("is-notch-chat");
  if (notchDemo) document.documentElement.classList.add("is-notch-chat-demo");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {notch ? (
      <NotchApp initialOpen={params.get("open") === "1"} />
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

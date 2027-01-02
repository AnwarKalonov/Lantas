import { createRef } from "react";
import { normalizeUrl, sleep } from "./util";

/**
 * In-app browser use. The WebView stays mounted for the whole session; this
 * bridge injects page scripts, collects their answers through postMessage, and
 * keeps URL/title/loading state for the address bar and the agent.
 */

export interface BrowserControl {
  ref: string;
  tag: string;
  role?: string;
  type?: string;
  label: string;
  href?: string;
  placeholder?: string;
  checked?: boolean;
  value?: string;
  options?: string;
}

export interface PageSnapshot {
  url: string;
  title: string;
  text: string;
  truncated?: boolean;
  controls: BrowserControl[];
  scrollY: number;
  scrollHeight: number;
}

export interface BrowserState {
  sourceUrl: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  started: boolean;
  /** Bumped on every new address. The WebView uses it as a key so Android loads it. */
  navSeq: number;
  error: string;
}

/* ------------------------------------------------------------ page scripts */
/* These functions are sent to the page with Function.toString(). Keep them
   self-contained: no imports, no closures, no async/await. */

function lantasSnapshot(_args: any) {
  var win: any = globalThis as any;
  var doc: any = win.document;
  if (!doc) return { error: "No document." };
  function clean(t: any) {
    return String(t == null ? "" : t).replace(/\s+/g, " ").trim();
  }
  function visible(el: any) {
    try {
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      var s = win.getComputedStyle(el);
      return !!s && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) !== 0;
    } catch (e) {
      return false;
    }
  }
  var els = doc.querySelectorAll(
    'a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="menuitem"],[role="switch"],[onclick],[contenteditable="true"],summary',
  );
  var refs: any[] = [];
  var controls: any[] = [];
  for (var i = 0; i < els.length && controls.length < 80; i++) {
    var el = els[i];
    if (!visible(el)) continue;
    var tag = String(el.tagName).toLowerCase();
    var label = "";
    if (tag === "input" || tag === "textarea" || tag === "select") {
      label = clean(
        el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name") || el.getAttribute("id") || "",
      );
    } else {
      label = clean(
        el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("value") || "",
      );
      if (!label) {
        var img = el.querySelector ? el.querySelector("img") : null;
        if (img) label = clean(img.getAttribute("alt") || "");
      }
    }
    var role = el.getAttribute("role");
    if (!label && !role && tag !== "select") continue;
    var item: any = { ref: "e" + (refs.length + 1), tag: tag, label: label.slice(0, 90) };
    if (role) item.role = role;
    if (tag === "a") {
      var href = el.getAttribute("href");
      if (href) item.href = String(href).slice(0, 220);
    }
    if (tag === "input") {
      item.type = el.type || "text";
      if (el.type === "checkbox" || el.type === "radio") item.checked = !!el.checked;
      else if (el.type !== "password" && el.value) item.value = clean(el.value).slice(0, 80);
    }
    if (tag === "textarea" && el.value) item.value = clean(el.value).slice(0, 120);
    if (el.getAttribute("placeholder")) item.placeholder = clean(el.getAttribute("placeholder")).slice(0, 60);
    if (tag === "select") {
      var opts: string[] = [];
      for (var k = 0; k < (el.options || []).length && k < 30; k++) {
        opts.push(clean(el.options[k].text || el.options[k].value));
      }
      item.options = opts.join(" | ");
      if (el.value) item.value = clean(el.value);
    }
    if (el.getAttribute("contenteditable") === "true") item.editable = true;
    refs.push(el);
    controls.push(item);
  }
  win.__lantasRefs = refs;
  var text = "";
  try {
    var body = doc.body || doc.documentElement;
    text = String(body && body.innerText ? body.innerText : body ? body.textContent : "");
    text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  } catch (e) {}
  var maxText = 6000;
  var root = doc.scrollingElement || doc.documentElement;
  return {
    url: String(win.location.href),
    title: clean(doc.title),
    text: text.slice(0, maxText),
    truncated: text.length > maxText,
    controls: controls,
    scrollY: Math.round(win.scrollY || (root && root.scrollTop) || 0),
    scrollHeight: Math.round((root && root.scrollHeight) || 0),
  };
}

function lantasClick(args: any) {
  var win: any = globalThis as any;
  var doc: any = win.document;
  function clean(t: any) {
    return String(t == null ? "" : t).replace(/\s+/g, " ").trim();
  }
  function labelOf(el: any) {
    return clean(
      el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || el.getAttribute("value") || "",
    );
  }
  var el: any = null;
  var ref = args && args.ref;
  if (ref != null && String(ref) !== "") {
    var n = parseInt(String(ref).replace(/^e/i, "").replace(/^@/, ""), 10);
    if (!isNaN(n) && win.__lantasRefs && win.__lantasRefs[n - 1]) el = win.__lantasRefs[n - 1];
    if (!el) return { ok: false, error: "The ref " + ref + " is not on the page now. Take a new snapshot." };
  } else if (args && args.text) {
    var want = clean(args.text).toLowerCase();
    var els = doc.querySelectorAll(
      'a,button,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[onclick],summary,label',
    );
    for (var i = 0; i < els.length && !el; i++) {
      if (labelOf(els[i]).toLowerCase() === want) el = els[i];
    }
    for (var j = 0; j < els.length && !el; j++) {
      if (labelOf(els[j]).toLowerCase().indexOf(want) >= 0) el = els[j];
    }
    if (!el) return { ok: false, error: 'No control with the text "' + args.text + '" was found. Take a snapshot to see the controls.' };
  } else {
    return { ok: false, error: "Give a ref from the snapshot or the text of a control." };
  }
  var label = labelOf(el);
  if (el.disabled) return { ok: false, error: "That control is disabled." };
  try {
    el.scrollIntoView({ block: "center", inline: "center" });
  } catch (e) {}
  try {
    el.click();
  } catch (e) {
    try {
      el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
    } catch (e2) {
      return { ok: false, error: String(((e2 as any) && (e2 as any).message) || e2) };
    }
  }
  return { ok: true, clicked: label.slice(0, 90), tag: String(el.tagName).toLowerCase() };
}

function lantasType(args: any) {
  var win: any = globalThis as any;
  var doc: any = win.document;
  var ref = args && args.ref;
  var n = parseInt(String(ref || "").replace(/^e/i, "").replace(/^@/, ""), 10);
  var el = !isNaN(n) && win.__lantasRefs ? win.__lantasRefs[n - 1] : null;
  if (!el && args && args.selector) {
    try {
      el = doc.querySelector(args.selector);
    } catch (e) {}
  }
  if (!el) return { ok: false, error: "No field matches that ref. Take a new snapshot." };
  var text = String(args && args.text != null ? args.text : "");
  try {
    el.focus();
  } catch (e) {}
  var tag = String(el.tagName).toLowerCase();
  if (tag === "input" || tag === "textarea") {
    try {
      var proto = tag === "textarea" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(el, text);
      else el.value = text;
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
    } catch (e) {
      return { ok: false, error: String(((e as any) && (e as any).message) || e) };
    }
  } else if (el.getAttribute && el.getAttribute("contenteditable") === "true") {
    el.textContent = text;
    try {
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
    } catch (e) {}
  } else {
    return { ok: false, error: "That control is not a text field." };
  }
  var submitted = false;
  if (args && args.submit) {
    var form = el.form || (el.closest ? el.closest("form") : null);
    if (form) {
      try {
        if (form.requestSubmit) form.requestSubmit();
        else form.submit();
        submitted = true;
      } catch (e) {}
    }
    if (!submitted) {
      try {
        el.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        el.dispatchEvent(new win.KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        submitted = true;
      } catch (e) {}
    }
  }
  return { ok: true, typed: text.slice(0, 80), submitted: submitted };
}

function lantasPress(args: any) {
  var win: any = globalThis as any;
  var doc: any = win.document;
  var key = String((args && args.key) || "Enter");
  var el = doc.activeElement || doc.body;
  var codes: any = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, ArrowDown: 40, ArrowUp: 38 };
  var code = codes[key] || 0;
  var notCancelled = true;
  try {
    var down = new win.KeyboardEvent("keydown", { key: key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true });
    notCancelled = el.dispatchEvent(down);
    if (key === "Enter") {
      el.dispatchEvent(new win.KeyboardEvent("keypress", { key: key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true }));
    }
    el.dispatchEvent(new win.KeyboardEvent("keyup", { key: key, code: key, keyCode: code, which: code, bubbles: true }));
  } catch (e) {
    return { ok: false, error: String(((e as any) && (e as any).message) || e) };
  }
  var submitted = false;
  if (key === "Enter" && notCancelled && el && el.closest) {
    var form = el.form || el.closest("form");
    if (form) {
      try {
        if (form.requestSubmit) form.requestSubmit();
        else form.submit();
        submitted = true;
      } catch (e) {}
    }
  }
  return { ok: true, key: key, submitted: submitted };
}

function lantasScroll(args: any) {
  var win: any = globalThis as any;
  var doc: any = win.document;
  function scrollable(el: any) {
    while (el && el !== doc.body && el !== doc.documentElement) {
      try {
        var s = win.getComputedStyle(el);
        if ((s.overflowY === "auto" || s.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 20) return el;
      } catch (e) {}
      el = el.parentElement;
    }
    return null;
  }
  var at = doc.elementFromPoint(Math.floor((win.innerWidth || 360) / 2), Math.floor((win.innerHeight || 640) / 2));
  var target = scrollable(at) || doc.scrollingElement || doc.documentElement;
  var dir = String((args && args.direction) || "down").toLowerCase();
  var pixels = Number(args && args.pixels) || Math.round((win.innerHeight || 700) * 0.75);
  if (dir === "up") target.scrollBy(0, -pixels);
  else if (dir === "top") target.scrollTo(0, 0);
  else if (dir === "bottom") target.scrollTo(0, target.scrollHeight || 0);
  else target.scrollBy(0, pixels);
  var root = doc.scrollingElement || doc.documentElement;
  return {
    ok: true,
    scrollY: Math.round(target === root ? win.scrollY || 0 : target.scrollTop || 0),
    scrollHeight: Math.round(target === root ? root.scrollHeight : target.scrollHeight),
  };
}

/* --------------------------------------------------------------- bridge */

type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

class BrowserBridge {
  // react-native-webview v14 types do not match React 19 refs yet; the runtime
  // object is the WebView instance with injectJavaScript/goBack/reload.
  webRef = createRef<any>();
  private state: BrowserState = {
    sourceUrl: "about:blank",
    url: "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    started: false,
    navSeq: 0,
    error: "",
  };
  private listeners = new Set<() => void>();
  private pending = new Map<string, Pending>();
  private loadWaiters: Array<() => void> = [];
  private callSeq = 0;

  getState = (): BrowserState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<BrowserState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  handleNavigation = (nav: {
    url?: string;
    title?: string;
    loading?: boolean;
    canGoBack?: boolean;
    canGoForward?: boolean;
  }) => {
    this.set({
      url: nav.url ?? this.state.url,
      title: nav.title ?? this.state.title,
      loading: nav.loading ?? this.state.loading,
      canGoBack: Boolean(nav.canGoBack),
      canGoForward: Boolean(nav.canGoForward),
    });
  };

  handleLoadEnd = () => {
    this.set({ loading: false, error: "" });
    const waiters = this.loadWaiters;
    this.loadWaiters = [];
    waiters.forEach((waiter) => waiter());
  };

  handleError = (event?: { nativeEvent?: { description?: string; code?: number } }) => {
    const detail = event?.nativeEvent?.description;
    this.set({ loading: false, error: detail ? `This page could not load: ${detail}` : "This page could not load. Check the address and the connection." });
    const waiters = this.loadWaiters;
    this.loadWaiters = [];
    waiters.forEach((waiter) => waiter());
  };

  handleMessage = (event: { nativeEvent: { data: string } }) => {
    let data: any;
    try {
      data = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (!data || !data.__lantas) return;
    const entry = this.pending.get(String(data.__lantas));
    if (!entry) return;
    this.pending.delete(String(data.__lantas));
    clearTimeout(entry.timer);
    if (data.ok) entry.resolve(data.value);
    else entry.reject(new Error(String(data.error || "The page action failed.")));
  };

  private awaitNextLoad(timeout: number): Promise<boolean> {
    return new Promise((resolve) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout>;
      const waiter = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(true);
      };
      this.loadWaiters.push(waiter);
      timer = setTimeout(() => {
        if (done) return;
        done = true;
        this.loadWaiters = this.loadWaiters.filter((item) => item !== waiter);
        resolve(false);
      }, timeout);
    });
  }

  /** Opens a web address and waits for the page to load. */
  async navigate(raw: string, timeout = 15000): Promise<string> {
    const text = String(raw ?? "").trim();
    const url = normalizeUrl(text) ?? (/^about:/i.test(text) ? text : null);
    if (!url) throw new Error(`"${text}" is not a web address. Use a full https:// URL or a domain like example.com.`);
    const pendingLoad = this.awaitNextLoad(timeout);
    // Android WebView ignores a source prop change on a mounted view, so a new
    // address gets a new key (navSeq) and the WebView mounts with the URL.
    this.set({
      sourceUrl: url,
      url,
      loading: true,
      started: true,
      title: "",
      error: "",
      navSeq: this.state.navSeq + 1,
    });
    await pendingLoad;
    await sleep(350);
    return url;
  }

  async back(): Promise<void> {
    if (!this.state.canGoBack) throw new Error("There is no earlier page to go back to.");
    const pendingLoad = this.awaitNextLoad(6000);
    this.webRef.current?.goBack();
    await Promise.race([pendingLoad, sleep(1500)]);
    await sleep(300);
  }

  async forward(): Promise<void> {
    if (!this.state.canGoForward) throw new Error("There is no later page to go forward to.");
    const pendingLoad = this.awaitNextLoad(6000);
    this.webRef.current?.goForward();
    await Promise.race([pendingLoad, sleep(1500)]);
    await sleep(300);
  }

  async reload(): Promise<void> {
    const pendingLoad = this.awaitNextLoad(15000);
    this.set({ loading: true });
    this.webRef.current?.reload();
    await pendingLoad;
    await sleep(300);
  }

  async settle(ms = 900): Promise<void> {
    await Promise.race([this.awaitNextLoad(5000), sleep(ms)]);
    await sleep(300);
  }

  private callPage<T = any>(fn: (...args: any[]) => any, args?: unknown): Promise<T> {
    const web = this.webRef.current;
    if (!web) return Promise.reject(new Error("The browser is not ready."));
    const id = `c${++this.callSeq}`;
    const payload = JSON.stringify(args === undefined ? null : args);
    const script =
      `(function(){var args=${payload};function send(p){try{window.ReactNativeWebView.postMessage(JSON.stringify(p));}catch(e){}}` +
      `try{var fn=(${fn.toString()});var out=fn(args);` +
      `if(out&&typeof out.then==="function"){out.then(function(v){send({__lantas:${JSON.stringify(id)},ok:true,value:v});},function(e){send({__lantas:${JSON.stringify(id)},ok:false,error:String(e&&e.message||e)});});}` +
      `else{send({__lantas:${JSON.stringify(id)},ok:true,value:out});}}catch(e){send({__lantas:${JSON.stringify(id)},ok:false,error:String(e&&e.message||e)});}})();true;`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("The page did not answer in time. It may still be loading."));
      }, 12000);
      this.pending.set(id, {
        resolve: (value: any) => resolve(value as T),
        reject,
        timer,
      });
      web.injectJavaScript(script);
    });
  }

  /** Runs JavaScript in the page; `return` sends a value back. */
  evaluate(code: string): Promise<any> {
    const web = this.webRef.current;
    if (!web) return Promise.reject(new Error("The browser is not ready."));
    const id = `c${++this.callSeq}`;
    const script =
      `(function(){function send(p){try{window.ReactNativeWebView.postMessage(JSON.stringify(p));}catch(e){}}` +
      `(async function(){try{var out=await (async function(){${code}\n}).call(window);var safe=null;` +
      `try{safe=JSON.parse(JSON.stringify(out===undefined?null:out));}catch(e){send({__lantas:${JSON.stringify(id)},ok:false,error:"The value cannot be sent back as JSON."});return;}` +
      `send({__lantas:${JSON.stringify(id)},ok:true,value:safe});}catch(e){send({__lantas:${JSON.stringify(id)},ok:false,error:String(e&&e.message||e)});}})();})();true;`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("The page script did not answer in time."));
      }, 15000);
      this.pending.set(id, {
        resolve: (value: any) => resolve(value),
        reject,
        timer,
      });
      web.injectJavaScript(script);
    });
  }

  async snapshot(): Promise<PageSnapshot> {
    const seen = await this.callPage<any>(lantasSnapshot, {});
    if (!seen || typeof seen !== "object") throw new Error("Could not read the page.");
    if (seen.error) throw new Error(String(seen.error));
    const snap: PageSnapshot = {
      url: String(seen.url ?? this.state.url),
      title: String(seen.title ?? ""),
      text: String(seen.text ?? ""),
      truncated: Boolean(seen.truncated),
      controls: Array.isArray(seen.controls) ? seen.controls : [],
      scrollY: Number(seen.scrollY) || 0,
      scrollHeight: Number(seen.scrollHeight) || 0,
    };
    this.set({ url: snap.url || this.state.url, title: snap.title || this.state.title });
    return snap;
  }

  async click(args: { ref?: string; text?: string }): Promise<string> {
    const result = await this.callPage<any>(lantasClick, args);
    if (!result?.ok) throw new Error(String(result?.error ?? "The click did not work."));
    await this.settle();
    return String(result.clicked ?? args.text ?? args.ref ?? "control");
  }

  async type(args: { ref?: string; selector?: string; text: string; submit?: boolean }): Promise<{ typed: string; submitted: boolean }> {
    const result = await this.callPage<any>(lantasType, args);
    if (!result?.ok) throw new Error(String(result?.error ?? "The typing did not work."));
    await this.settle(args.submit ? 1100 : 350);
    return { typed: String(result.typed ?? args.text), submitted: Boolean(result.submitted) };
  }

  async press(key: string): Promise<void> {
    const result = await this.callPage<any>(lantasPress, { key });
    if (!result?.ok) throw new Error(String(result?.error ?? "The key press did not work."));
    await this.settle(key === "Enter" ? 1100 : 350);
  }

  async scroll(args: { direction?: string; pixels?: number }): Promise<{ scrollY: number; scrollHeight: number }> {
    const result = await this.callPage<any>(lantasScroll, args);
    if (!result?.ok) throw new Error(String(result?.error ?? "The scroll did not work."));
    await sleep(350);
    return { scrollY: Number(result.scrollY) || 0, scrollHeight: Number(result.scrollHeight) || 0 };
  }
}

export const browser = new BrowserBridge();

export function formatSnapshot(snap: PageSnapshot): string {
  const lines: string[] = [`URL: ${snap.url}`, `Title: ${snap.title || "(no title)"}`];
  if (snap.controls.length) {
    lines.push("", "Controls:");
    for (const control of snap.controls) {
      let line = `${control.ref} ${control.role || control.tag}`;
      if (control.tag === "input" && control.type) line += `[${control.type}]`;
      line += ` "${control.label}"`;
      if (control.href) line += ` -> ${control.href}`;
      if (control.placeholder) line += ` (placeholder: "${control.placeholder}")`;
      if (typeof control.checked === "boolean") line += control.checked ? " (checked)" : " (unchecked)";
      if (control.value) line += ` (value: "${control.value}")`;
      if (control.options) line += ` (options: ${control.options})`;
      lines.push(line);
    }
  } else {
    lines.push("", "Controls: none found. Use evaluate to look at the page.");
  }
  lines.push("", "Page text:", snap.text || "(empty)");
  if (snap.truncated) lines.push("(page text was cut; use evaluate for more)");
  if (snap.scrollHeight > 0) lines.push("", `Scroll: ${snap.scrollY} of ${snap.scrollHeight}px`);
  return lines.join("\n").slice(0, 12000);
}

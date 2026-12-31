/**
 * Lantas Browser Bridge — content script.
 *
 * Reads the page into a small, model-friendly shape and performs clicks,
 * typing, Enter and scrolling on request. Runs only in http(s) tabs.
 */

(() => {
  if (window.__lantasBridge) return;
  window.__lantasBridge = true;

  const MAX_ELEMENTS = 80;
  const MAX_TEXT = 40_000;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /* ---------------------------------------------------------- agent cursor */
  // The page gets a real blue pointer, so a person watching Chrome can see
  // where the agent is about to act. It lives in a shadow root and is pointer
  // transparent, so no site styles can hide it and it never blocks a click.
  const POINTER_ID = "lantas-agent-pointer";
  const pointer = {
    x: Math.round(window.innerWidth / 2),
    y: Math.round(window.innerHeight / 2),
    frame: 0,
  };

  function pointerNode() {
    let node = document.getElementById(POINTER_ID);
    if (node && node.shadowRoot) return node;
    node = document.createElement("div");
    node.id = POINTER_ID;
    node.style.cssText =
      "all:initial;position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:0;height:0;will-change:transform";
    const root = node.attachShadow({ mode: "open" });
    root.innerHTML =
      "<style>" +
      ".arrow{position:absolute;left:0;top:0;width:20px;height:26px;filter:drop-shadow(0 3px 8px rgba(8,20,40,.4));}" +
      ".ring{position:absolute;left:-16px;top:-16px;width:32px;height:32px;border-radius:50%;border:2px solid #3b82f6;opacity:0;}" +
      ".ring.on{animation:ripple .55s ease-out;}" +
      ".dot{position:absolute;left:-3px;top:-3px;width:6px;height:6px;border-radius:50%;background:#3b82f6;box-shadow:0 0 0 4px rgba(59,130,246,.22);}" +
      "@keyframes ripple{0%{opacity:.9;transform:scale(.3)}100%{opacity:0;transform:scale(1.6)}}" +
      "</style>" +
      '<svg class="arrow" viewBox="0 0 18 24" aria-hidden="true">' +
      '<path d="M2 1.5 16 13.5l-6.4.9 3.2 6.1-2.8 1.4-3.1-6.2L2 19.7z" fill="#2563eb" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>' +
      "</svg><span class=\"ring\"></span><span class=\"dot\"></span>";
    document.documentElement.appendChild(node);
    return node;
  }

  function movePointer(x, y, pulse = false, duration) {
    const node = pointerNode();
    node.style.opacity = "1";
    const root = node.shadowRoot;
    const ring = root.querySelector(".ring");
    const distance = Math.hypot(x - pointer.x, y - pointer.y);
    const ms = duration ?? Math.min(520, Math.max(140, distance * 1.1));
    const from = { x: pointer.x, y: pointer.y };
    const started = performance.now();
    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    cancelAnimationFrame(pointer.frame);
    const step = (now) => {
      const t = Math.min(1, (now - started) / (ms || 1));
      const e = ease(t);
      const x = from.x + (x - from.x) * e;
      const y = from.y + (y - from.y) * e;
      node.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
      pointer.x = x;
      pointer.y = y;
      if (t < 1) {
        pointer.frame = requestAnimationFrame(step);
        return;
      }
      pointer.x = x;
      pointer.y = y;
      if (pulse && ring) {
        ring.classList.remove("on");
        void ring.offsetWidth;
        ring.classList.add("on");
      }
    };
    pointer.frame = requestAnimationFrame(step);
    clearTimeout(pointer.hide);
    pointer.hide = setTimeout(() => {
      if (node) node.style.opacity = "0";
    }, 60000);
  }

  async function pointAt(el, kind = "click") {
    if (!el || typeof el.getBoundingClientRect !== "function") return;
    try {
      el.scrollIntoView({ block: "center", inline: "center" });
    } catch {
      /* nothing to scroll */
    }
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    movePointer(x, y, false, 240);
    await sleep(240);
    if (kind === "click" || kind === "type") movePointer(x, y, true, 1);
  }

  function tidy(value, max = 140) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  }

  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    if (Number(style.opacity) < 0.06) return false;
    return true;
  }

  function selectorFor(el) {
    if (el.id && /^[A-Za-z][\w:-]*$/.test(el.id)) {
      const candidate = `#${CSS.escape(el.id)}`;
      try {
        if (document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        /* invalid id, fall through */
      }
    }
    const name = el.getAttribute("name");
    if (name) {
      const candidate = `${el.tagName.toLowerCase()}[name="${CSS.escape(name)}"]`;
      try {
        if (document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        /* keep going */
      }
    }
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 5) {
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      if (node === document.body) break;
      node = parent;
    }
    return parts.join(" > ");
  }

  function labelFor(el) {
    const tag = el.tagName.toLowerCase();
    const direct =
      el.getAttribute("aria-label") ||
      el.getAttribute("placeholder") ||
      (tag === "input" ? el.value : "") ||
      el.getAttribute("alt") ||
      el.getAttribute("title") ||
      el.innerText ||
      el.textContent;
    const label = tidy(direct);
    if (label) return label;
    const labelled = el.getAttribute("aria-labelledby");
    if (labelled) {
      const node = document.getElementById(labelled);
      if (node?.textContent) return tidy(node.textContent);
    }
    return tidy(tag === "a" ? el.getAttribute("href") || "link" : tag);
  }

  function kindFor(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || el.getAttribute("role") === "button") return "button";
    if (tag === "input") return el.type || "input";
    if (tag === "textarea") return "text";
    if (tag === "select") return "select";
    if (el.isContentEditable) return "text";
    return tag;
  }

  // Modern apps hide controls behind open shadow roots and same-origin
  // iframes. Walk both, with a hard scan cap so a huge page cannot stall.
  function deepRoots() {
    const roots = [document];
    let scanned = 0;
    for (let index = 0; index < roots.length && scanned < 5000; index += 1) {
      const root = roots[index];
      let elements = [];
      try {
        elements = Array.from(root.querySelectorAll("*"));
      } catch {
        continue;
      }
      for (const el of elements) {
        scanned += 1;
        if (scanned >= 5000) break;
        if (el.shadowRoot && !roots.includes(el.shadowRoot)) roots.push(el.shadowRoot);
        if (el.tagName === "IFRAME") {
          try {
            const doc = el.contentDocument;
            if (doc && !roots.includes(doc)) roots.push(doc);
          } catch {
            /* cross-origin iframe: Chrome will not expose it */
          }
        }
      }
    }
    return roots;
  }

  function deepQuery(selector) {
    const found = [];
    for (const root of deepRoots()) {
      try {
        for (const el of root.querySelectorAll(selector)) found.push(el);
      } catch {
        /* a detached root can disappear while scanning */
      }
    }
    return found;
  }

  function interactive() {
    const nodes = deepQuery(
      'a[href], button, [role="button"], input:not([type="hidden"]), textarea, select, summary, [contenteditable="true"], [role="textbox"]',
    );
    const list = [];
    for (const el of nodes) {
      if (list.length >= MAX_ELEMENTS) break;
      if (!visible(el)) continue;
      list.push(el);
    }
    return list;
  }

  function readPage() {
    const clone = document.body ? document.body.cloneNode(true) : null;
    if (clone) {
      clone
        .querySelectorAll("script,style,noscript,svg,template,iframe,canvas")
        .forEach((node) => node.remove());
    }
    const bodyText = String(clone?.textContent || "")
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const formState = (() => {
      const forms = deepQuery("form").slice(0, 4);
      if (!forms.length) return "";
      return forms
        .map((form, index) => {
          const fields = Array.from(form.elements || [])
            .filter((el) => ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
            .map((el) => {
              const name = el.getAttribute("name") || el.getAttribute("placeholder") || el.type;
              return `${name}${el.required ? "*" : ""}`;
            })
            .slice(0, 12)
            .join(", ");
          return `Form ${index + 1}: ${fields || "no named fields"}`;
        })
        .join(" | ");
    })();
    const text = [
      bodyText,
      formState ? `Forms: ${formState}` : "",
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, MAX_TEXT);
    const description =
      document.querySelector("meta[name='description']")?.getAttribute("content") ||
      document.querySelector("meta[property='og:description']")?.getAttribute("content") ||
      "";
    return {
      url: location.href,
      title: document.title || location.hostname,
      description: tidy(description, 300),
      text,
      words: text ? text.split(/\s+/).length : 0,
    };
  }

  function readElements() {
    return interactive().map((el, index) => ({
      i: index,
      tag: el.tagName.toLowerCase(),
      kind: kindFor(el),
      label: labelFor(el),
      selector: selectorFor(el),
    }));
  }

  function findTarget(options = {}) {
    if (typeof options.index === "number") {
      const list = interactive();
      return list[options.index] || null;
    }
    if (options.selector) {
      try {
        const found = document.querySelector(options.selector);
        if (found) return found;
      } catch {
        /* not a valid selector, try text */
      }
    }
    const wanted = tidy(options.text, 200).toLowerCase();
    if (!wanted) return null;
    const candidates = interactive();
    return (
      candidates.find((el) => labelFor(el).toLowerCase() === wanted) ||
      candidates.find((el) => labelFor(el).toLowerCase().includes(wanted)) ||
      candidates.find((el) => {
        const words = labelFor(el).toLowerCase().split(/\s+/);
        return words.includes(wanted);
      }) ||
      null
    );
  }

  function setNativeValue(el, value) {
    const proto =
      el.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : el.tagName === "SELECT"
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
  }

  async function act(message) {
    const action = message.action;

    if (action === "point") {
      const el = findTarget(message);
      if (!el) return { ok: false, error: "That control was not found on the page." };
      // Real CDP input bypasses this script, so the pointer is drawn here
      // before the background worker sends the actual mouse event.
      await pointAt(el, "click");
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      return {
        ok: true,
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        label: labelFor(el) || el.tagName.toLowerCase(),
      };
    }

    if (action === "focus") {
      const el = findTarget(message) || document.activeElement;
      if (!el || el === document.body) {
        return { ok: false, error: "No field is focused. Click the field first." };
      }
      const editable =
        /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
      if (!editable) {
        return { ok: false, error: "That control is not a text field." };
      }
      await pointAt(el, "type");
      el.scrollIntoView({ block: "center", inline: "center" });
      if (typeof el.focus === "function") el.focus();
      if (el.select) {
        el.select();
      } else if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection();
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } else if (typeof el.click === "function") {
        el.click();
      }
      return { ok: true, label: labelFor(el) || el.tagName.toLowerCase() };
    }

    if (action === "pointer") {
      const x = Number(message.x);
      const y = Number(message.y);
      movePointer(x, y, false, 220);
      await sleep(220);
      movePointer(x, y, true, 1);
      return { ok: true };
    }

    if (action === "click_at") {
      const x = Number(message.x);
      const y = Number(message.y);
      const el = document.elementFromPoint(x, y);
      if (!el) return { ok: false, error: "Nothing is at those coordinates." };
      const base = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        button: 0,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      };
      movePointer(x, y, false, 240);
      await sleep(240);
      movePointer(x, y, true, 1);
      for (const type of ["pointerover", "pointerenter", "pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        const Ctor = type.indexOf("pointer") === 0 ? PointerEvent : MouseEvent;
        el.dispatchEvent(new Ctor(type, { ...base, buttons: type.endsWith("down") ? 1 : 0 }));
      }
      await sleep(300);
      return { ok: true, detail: `Clicked at ${x}, ${y}`, page: readPage(), elements: readElements() };
    }

    if (action === "press") {
      const key = String(message.key || "Enter");
      const el = document.activeElement || document.body;
      for (const type of ["keydown", "keypress", "keyup"]) {
        el.dispatchEvent(
          new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true }),
        );
      }
      if (key === "Enter" && el.form && typeof el.form.requestSubmit === "function") {
        el.form.requestSubmit();
      }
      await sleep(350);
      return {
        ok: true,
        detail: `Pressed ${key}`,
        page: readPage(),
        elements: readElements(),
      };
    }

    if (action === "select") {
      const el = findTarget(message);
      if (!el) return { ok: false, error: "That control was not found on the page." };
      const value = String(message.value ?? message.text ?? "");
      el.focus();
      setNativeValue(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(250);
      return {
        ok: true,
        detail: `Selected ${value}`,
        page: readPage(),
        elements: readElements(),
      };
    }

    if (action === "hover") {
      const el = findTarget(message);
      if (!el) return { ok: false, error: "That control was not found on the page." };
      await pointAt(el, "hover");
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      const base = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      };
      for (const type of ["pointerover", "pointerenter", "mouseover", "mousemove"]) {
        el.dispatchEvent(new (type.indexOf("pointer") === 0 ? PointerEvent : MouseEvent)(type, base));
      }
      await sleep(200);
      return { ok: true, detail: labelFor(el) || el.tagName.toLowerCase() };
    }

    if (action === "check") {
      const el = findTarget(message);
      if (!el) return { ok: false, error: "That control was not found on the page." };
      const wanted = message.checked !== false;
      const current = el.getAttribute("aria-checked") === "true" || Boolean(el.checked);
      if (current !== wanted) el.click();
      await sleep(200);
      const after = el.getAttribute("aria-checked") === "true" || Boolean(el.checked);
      return after === wanted
        ? { ok: true, detail: wanted ? "Checked" : "Unchecked", page: readPage(), elements: readElements() }
        : { ok: false, error: "The control did not change state." };
    }

    if (action === "scroll_to") {
      // The app names a control from the latest snapshot (its number, like
      // "12", or its label) or asks for the top or bottom of the page.
      const raw = String(message.ref ?? message.selector ?? "").trim();
      if (/^-(top|up)$/i.test(raw)) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        await sleep(250);
        return { ok: true, detail: "Scrolled to the top", page: readPage(), elements: readElements() };
      }
      if (/^-(bottom|down)$/i.test(raw)) {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
        await sleep(250);
        return { ok: true, detail: "Scrolled to the bottom", page: readPage(), elements: readElements() };
      }
      let el = null;
      const numeric = Number(raw.replace(/^e/i, ""));
      if (raw && Number.isInteger(numeric)) el = interactive()[numeric] || null;
      if (!el && raw) el = findTarget({ selector: raw }) || findTarget({ text: raw });
      if (!el) return { ok: false, error: "That control was not found on the page. Take a fresh snapshot." };
      await pointAt(el, "scroll");
      el.scrollIntoView({ block: "center", inline: "center" });
      await sleep(220);
      return {
        ok: true,
        detail: `Scrolled to ${labelFor(el) || el.tagName.toLowerCase()}`,
        page: readPage(),
        elements: readElements(),
      };
    }

    if (action === "scroll") {
      const dy = Number(message.dy) || 600;
      window.scrollBy({ top: dy, behavior: "smooth" });
      await sleep(250);
      return { ok: true, detail: dy > 0 ? "Scrolled down" : "Scrolled up" };
    }

    if (action === "highlight") {
      const el = findTarget(message);
      if (!el) return { ok: false, error: "Nothing on the page matched that." };
      el.scrollIntoView({ block: "center", inline: "center" });
      const rect = el.getBoundingClientRect();
      const box = document.createElement("div");
      box.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;border:2px solid #7aa87f;border-radius:8px;pointer-events:none;z-index:2147483646;transition:opacity .4s ease;`;
      document.body.appendChild(box);
      setTimeout(() => box.remove(), 1600);
      return { ok: true, detail: "Found it on the page" };
    }

    if (action === "enter") {
      const el = document.activeElement || document.body;
      for (const type of ["keydown", "keypress", "keyup"]) {
        el.dispatchEvent(
          new KeyboardEvent(type, { key: "Enter", code: "Enter", bubbles: true, cancelable: true }),
        );
      }
      if (el.form && typeof el.form.requestSubmit === "function") el.form.requestSubmit();
      await sleep(500);
      return {
        ok: true,
        detail: "Pressed Enter",
        page: readPage(),
        elements: readElements(),
      };
    }

    if (action === "type") {
      const el = message.selector || message.index != null
        ? findTarget(message)
        : document.activeElement;
      if (!el || el === document.body) {
        return { ok: false, error: "That field was not found on the page." };
      }
      await pointAt(el, "type");
      el.scrollIntoView({ block: "center", inline: "center" });
      if (typeof el.focus === "function") el.focus();
      const text = String(message.text ?? "");
      if (
        !el.isContentEditable &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)
      ) {
        return { ok: false, error: "That control is not a text field." };
      }

      if (el.isContentEditable) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
      } else {
        setNativeValue(el, text);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (message.submit) {
        const form = el.form || el.closest("form");
        if (form && typeof form.requestSubmit === "function") form.requestSubmit();
      }
      await sleep(400);
      return {
        ok: true,
        detail: `Typed into ${labelFor(el) || "the page"}`,
        page: readPage(),
        elements: readElements(),
      };
    }

    // Default: click.
    const el = findTarget(message);
    if (!el) {
      return { ok: false, error: "Nothing on the page matched that." };
    }
    await pointAt(el, "click");
    el.scrollIntoView({ block: "center", inline: "center" });
    if (typeof el.focus === "function") el.focus();
    el.click();
    await sleep(450);
    return {
      ok: true,
      detail: `Clicked ${labelFor(el) || el.tagName.toLowerCase()}`,
      page: readPage(),
      elements: readElements(),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (!message || (message.cmd !== "inspect" && message.cmd !== "act")) return undefined;
    (async () => {
      try {
        if (message.cmd === "inspect") {
          respond({ ok: true, page: readPage(), elements: readElements() });
        } else {
          respond(await act(message));
        }
      } catch (error) {
        respond({ ok: false, error: String(error?.message || error) });
      }
    })();
    return true;
  });
})();

/* The notch demo: tabs, a collapse, and a slow cycle that stops when you look. */
(() => {
  const root = document.querySelector("[data-notch]");
  const fit = document.querySelector("[data-nt-fit]");
  if (!root || !fit) return;

  const tabs = Array.from(root.querySelectorAll("[data-nt-tab]"));
  const panes = Array.from(root.querySelectorAll("[data-nt-pane]"));
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const OPEN_HEIGHT = 223;
  const CLOSED_HEIGHT = 44;

  let index = 0;
  let timer = 0;
  let paused = false;

  const show = (id, focus = false) => {
    const next = tabs.findIndex((tab) => tab.dataset.ntTab === id);
    if (next < 0) return;
    index = next;
    tabs.forEach((tab, i) => {
      const on = i === next;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", String(on));
      if (on && focus) tab.focus({ preventScroll: true });
    });
    panes.forEach((pane) => pane.classList.toggle("is-on", pane.dataset.ntPane === id));
  };

  const size = () => {
    const width = fit.parentElement.clientWidth;
    const scale = Math.min(1, width / 640);
    fit.style.setProperty("--nt-scale", String(scale));
    fit.style.height = `${(root.dataset.open === "false" ? CLOSED_HEIGHT : OPEN_HEIGHT) * scale}px`;
  };

  const stop = () => {
    if (timer) window.clearInterval(timer);
    timer = 0;
  };

  const start = () => {
    if (reduce) return;
    stop();
    timer = window.setInterval(() => {
      if (paused || root.dataset.open === "false") return;
      show(tabs[(index + 1) % tabs.length].dataset.ntTab);
    }, 4200);
  };

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      show(tab.dataset.ntTab);
      start();
    });
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      show(next.dataset.ntTab, true);
    });
  });

  const bar = root.querySelector("[data-nt-bar]");
  bar?.addEventListener("click", (event) => {
    if (root.dataset.open !== "false") return;
    if (event.target.closest("button")) return;
    root.dataset.open = "true";
    size();
    start();
  });

  const collapse = root.querySelector("[data-nt-collapse]");
  collapse?.addEventListener("click", (event) => {
    event.stopPropagation();
    root.dataset.open = root.dataset.open === "false" ? "true" : "false";
    size();
    if (root.dataset.open === "false") stop();
    else start();
  });

  root.addEventListener("pointerenter", () => {
    paused = true;
  });
  root.addEventListener("pointerleave", () => {
    paused = false;
  });
  root.addEventListener("focusin", () => {
    paused = true;
  });
  root.addEventListener("focusout", () => {
    paused = false;
  });

  new ResizeObserver(size).observe(fit.parentElement);
  size();
  start();
})();

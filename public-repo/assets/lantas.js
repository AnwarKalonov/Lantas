/* Lantas website 1.60 — shared behaviour.
   Stars, scroll reveals, parallax frames, the bottom dock, the smart download
   button, the demo video chapters, the interactive notch, the app tour,
   copy buttons and the FAQ. No dependencies. */
(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const RELEASE = "https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/";

  /* ---------------------------------------------------------------- stars */
  $$("[data-stars]").forEach((field) => {
    if (field.childElementCount) return;
    const n = window.innerWidth < 700 ? 46 : 96;
    const frag = document.createDocumentFragment();
    let seed = 20261230;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < n; i++) {
      const star = document.createElement("i");
      const size = rnd() < 0.14 ? 3 : rnd() < 0.5 ? 2 : 1.4;
      star.style.left = (rnd() * 100).toFixed(2) + "%";
      star.style.top = (rnd() * 100).toFixed(2) + "%";
      star.style.width = star.style.height = size + "px";
      star.style.opacity = (0.25 + rnd() * 0.65).toFixed(2);
      star.style.animationDelay = (-rnd() * 6).toFixed(2) + "s";
      star.style.animationDuration = (3.6 + rnd() * 4).toFixed(2) + "s";
      if (size > 2 && rnd() < 0.6) star.className = "spark";
      frag.appendChild(star);
    }
    field.appendChild(frag);
  });

  /* ---------------------------------------------------------------- top bar on scroll */
  const topbar = $(".topbar");
  if (topbar) {
    const onScroll = () => topbar.classList.toggle("scrolled", window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ---------------------------------------------------------------- reveals */
  const revealEls = $$(".reveal");
  if (revealEls.length) {
    if (!("IntersectionObserver" in window) || reduceMotion.matches) {
      revealEls.forEach((el) => el.classList.add("in"));
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("in");
              io.unobserve(entry.target);
            }
          });
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
      );
      revealEls.forEach((el) => io.observe(el));
    }
  }

  /* ---------------------------------------------------------------- parallax frames */
  const tiltEls = $$("[data-tilt]");
  if (tiltEls.length && !reduceMotion.matches) {
    let ticking = false;
    const update = () => {
      ticking = false;
      const vh = window.innerHeight || 1;
      tiltEls.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom < -80 || r.top > vh + 80) return;
        const p = Math.max(0, Math.min(1, (vh - r.top) / (vh + r.height * 0.55)));
        const ease = 1 - Math.pow(1 - p, 2);
        const maxRx = parseFloat(el.dataset.tilt || "12");
        el.style.setProperty("--rx", (maxRx * (1 - ease)).toFixed(2) + "deg");
        el.style.setProperty("--sc", (0.965 + 0.035 * ease).toFixed(4));
      });
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    update();
  } else {
    tiltEls.forEach((el) => el.style.setProperty("--rx", "0deg"));
  }

  /* ---------------------------------------------------------------- dock */
  const dock = $(".dock");
  if (dock) {
    const links = $$("a", dock);
    const setDock = (index) => {
      links.forEach((a, i) => {
        if (i === index) a.setAttribute("aria-current", "true");
        else a.removeAttribute("aria-current");
      });
      dock.style.setProperty("--dock-i", String(index));
    };
    const current = links.findIndex((a) => a.getAttribute("aria-current") === "page" || a.getAttribute("aria-current") === "true");
    if (current >= 0) setDock(current);
    if (document.body.dataset.page === "home") {
      const sections = links
        .map((a, i) => {
          const id = (a.getAttribute("href") || "").replace(/^#/, "");
          const el = id ? document.getElementById(id) : null;
          return el ? { el, i } : null;
        })
        .filter(Boolean);
      if (sections.length && "IntersectionObserver" in window) {
        const visible = new Map();
        const io = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              const item = sections.find((s) => s.el === entry.target);
              if (item) visible.set(item.i, entry.isIntersecting);
            });
            let best = -1;
            sections.forEach((s) => {
              if (visible.get(s.i)) best = s.i;
            });
            if (best >= 0) setDock(best);
            else if (window.scrollY < window.innerHeight * 0.5) setDock(0);
          },
          { rootMargin: "-45% 0px -45% 0px", threshold: 0 }
        );
        sections.forEach((s) => io.observe(s.el));
      }
    }
  }

  /* ---------------------------------------------------------------- smart download */
  $$("[data-smart-download]").forEach((link) => {
    const label = $("[data-smart-label]", link);
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    const isMac = /Mac/i.test(platform) || /Mac OS X/i.test(ua);
    const isWin = /Win/i.test(platform) || /Windows/i.test(ua);
    const isLinux = /Linux/i.test(platform) || (/Linux/i.test(ua) && !/Android/i.test(ua));
    if (isWin) {
      link.href = RELEASE + "Lantas-1.60.0-x64-setup.exe";
      if (label) label.textContent = "Download for Windows";
      link.dataset.os = "win";
    } else if (isLinux) {
      link.href = RELEASE + "Lantas-1.60.0-amd64.AppImage";
      if (label) label.textContent = "Download for Linux";
      link.dataset.os = "linux";
    } else if (isMac) {
      link.href = RELEASE + "Lantas-1.60.0-arm64.dmg";
      if (label) label.textContent = "Download for macOS";
      link.dataset.os = "mac";
    } else {
      link.href = "download.html";
      link.dataset.os = "other";
    }
  });

  /* ---------------------------------------------------------------- demo video chapters */
  $$("[data-chapters]").forEach((bar) => {
    const scope = bar.closest("section") || document;
    const video = $("video", scope);
    if (!video) return;
    const buttons = $$("[data-at]", bar);
    const setOn = (index) => buttons.forEach((b, i) => b.classList.toggle("on", i === index));
    buttons.forEach((btn, i) => {
      btn.addEventListener("click", () => {
        const at = parseFloat(btn.dataset.at || "0");
        const play = video.play();
        if (play && play.catch) play.catch(() => {});
        const jump = () => {
          try {
            video.currentTime = at;
          } catch (e) {}
        };
        if (video.readyState >= 1) jump();
        else video.addEventListener("loadedmetadata", jump, { once: true });
        // Some servers cannot seek until the first frames arrive; try once more.
        video.addEventListener("canplay", jump, { once: true });
        setOn(i);
      });
    });
    video.addEventListener("timeupdate", () => {
      const t = video.currentTime;
      let index = 0;
      buttons.forEach((b, i) => {
        if (t >= parseFloat(b.dataset.at || "0") - 0.05) index = i;
      });
      if (t < parseFloat(buttons[0].dataset.at || "0") - 0.1) index = -1;
      setOn(index);
    });
    video.addEventListener("ended", () => setOn(-1));
    video.addEventListener("click", () => {
      if (video.paused) {
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
      } else {
        video.pause();
      }
    });
  });

  /* ---------------------------------------------------------------- interactive notch */
  $$("[data-notch]").forEach((root) => {
    const video = $("[data-notch-video]", root);
    const cap = $("[data-notch-cap]", root);
    const autoBtn = $("[data-notch-auto]", root);
    const tabs = $$("[data-notch-tab]", root);
    if (!video || !tabs.length) return;
    const clips = {
      home: { src: "assets/notch/home.mp4", title: "Home", text: "Music, timers and the system at a glance, drawn inside the notch itself." },
      lantas: { src: "assets/notch/lantas.mp4", title: "Lantas", text: "The live agent bar: the thinking orb, the current step and the model picker, one line at a time." },
      clipboard: { src: "assets/notch/clipboard.mp4", title: "Clipboard", text: "Everything you copied, newest first, with one tap to copy it again." },
      shelf: { src: "assets/notch/shelf.mp4", title: "Shelf", text: "Drop files on the notch to keep them close. AirDrop and the shelf wait right where the camera is." },
      full: { src: "assets/notch/full.mp4", title: "The whole tour", text: "Home, Lantas, Clipboard and Shelf in one go. Pick a tab above to take over." },
      collapsed: { src: "assets/notch/collapsed.mp4", title: "Closed", text: "Closed, the notch is a bar again. While Lantas works it shows Thinking…, the current step, or Done." },
    };
    const order = ["home", "lantas", "clipboard", "shelf", "full", "collapsed"];
    let current = "home";
    let auto = !reduceMotion.matches;
    let timer = 0;
    const paintAuto = () => {
      if (!autoBtn) return;
      autoBtn.setAttribute("aria-pressed", auto ? "true" : "false");
      const txt = $("span", autoBtn);
      if (txt) txt.textContent = auto ? "Auto tour" : "Auto tour off";
    };
    const schedule = () => {
      window.clearTimeout(timer);
      if (!auto) return;
      timer = window.setTimeout(() => {
        if (current === "full" || current === "collapsed") {
          pick("home", true);
        } else {
          pick(order[(order.indexOf(current) + 1) % 4], true);
        }
      }, 5200);
    };
    function pick(name, fromAuto) {
      const clip = clips[name];
      if (!clip) return;
      current = name;
      tabs.forEach((t) => t.setAttribute("aria-selected", t.dataset.notchTab === name ? "true" : "false"));
      if (video.dataset.clip !== name) {
        video.dataset.clip = name;
        video.poster = "assets/notch/" + name + ".jpg";
        video.src = clip.src;
        video.load();
      }
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
      if (cap) cap.innerHTML = "<b>" + clip.title + ".</b> " + clip.text;
      if (!fromAuto) {
        auto = false;
        window.clearTimeout(timer);
      } else {
        schedule();
      }
      paintAuto();
    }
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => pick(tab.dataset.notchTab, false));
    });
    if (autoBtn) {
      autoBtn.addEventListener("click", () => {
        auto = !auto;
        paintAuto();
        if (auto) {
          schedule();
          const p = video.play();
          if (p && p.catch) p.catch(() => {});
        } else {
          window.clearTimeout(timer);
        }
      });
    }
    video.addEventListener("pointerenter", () => window.clearTimeout(timer));
    video.addEventListener("pointerleave", () => {
      if (auto) schedule();
    });
    video.addEventListener("ended", () => {
      if (current === "full" || current === "collapsed") {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => pick("home", true), 1400);
      }
    });
    paintAuto();
    pick("home", true);
  });

  /* ---------------------------------------------------------------- app tour */
  $$("[data-tour]").forEach((root) => {
    const img = $("[data-tour-img]", root);
    const title = $("[data-tour-title]", root);
    const text = $("[data-tour-text]", root);
    const chips = $("[data-tour-chips]", root);
    const bar = $("[data-tour-bar]", root);
    if (!img) return;
    const state = { surface: "home", theme: "dark" };
    const copy = {
      home: {
        title: "Home and chat",
        text: "One thread for the folder, the screen and the page in front of you. Ask, watch each step arrive, and switch model mid-task. The chat is one flat tone in dark mode, with plain replies and a thinking panel you can fold.",
        chips: ["Attachments", "Rewind a turn", "⌘ K palette", "LaTeX answers", "To-do list"],
      },
      browser: {
        title: "Lantas Browser",
        text: "Its own browser, or your real Chrome through the extension. The page is read as text and numbered controls, the agent clicks by label and re-reads the page after every action. The side panel asks about the page you are on without leaving it.",
        chips: ["Reads the DOM", "Clicks by label", "Side panel", "Chrome extension", "Agent can act"],
      },
    };
    const apply = (instant) => {
      const src = "assets/img/app-" + state.surface + "-" + state.theme + ".png";
      const info = copy[state.surface];
      if (title) title.textContent = info.title;
      if (bar) bar.textContent = "Lantas — " + (state.surface === "home" ? "Home" : "Lantas Browser") + " · " + state.theme;
      if (text) text.textContent = info.text;
      if (chips) chips.innerHTML = info.chips.map((c) => "<span>" + c + "</span>").join("");
      const show = () => {
        img.src = src;
        img.alt = (state.surface === "home" ? "Lantas Home" : "Lantas Browser") + " in " + state.theme + " mode";
      };
      if (instant || reduceMotion.matches) {
        show();
        img.style.opacity = "1";
        img.style.transform = "none";
        return;
      }
      img.style.opacity = "0";
      img.style.transform = "scale(1.015)";
      window.setTimeout(show, 170);
      const done = () => {
        img.style.opacity = "1";
        img.style.transform = "none";
      };
      img.addEventListener("load", done, { once: true });
      window.setTimeout(done, 600);
    };
    $$("[data-tour-surface]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        state.surface = btn.dataset.tourSurface;
        $$("[data-tour-surface]", root).forEach((b) => b.setAttribute("aria-pressed", b === btn ? "true" : "false"));
        apply(false);
      });
    });
    $$("[data-tour-theme]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        state.theme = btn.dataset.tourTheme;
        $$("[data-tour-theme]", root).forEach((b) => b.setAttribute("aria-pressed", b === btn ? "true" : "false"));
        apply(false);
      });
    });
  });

  /* ---------------------------------------------------------------- copy buttons */
  $$("[data-copy]").forEach((btn) => {
    const label = $(".label, .copy-label", btn);
    const original = label ? label.textContent : "";
    btn.addEventListener("click", async () => {
      const text = btn.dataset.copy || "";
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch (e) {}
      if (!ok) {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand("copy");
          ta.remove();
        } catch (e) {}
      }
      btn.classList.add("done");
      if (label) label.textContent = ok ? "copied" : "select";
      window.setTimeout(() => {
        btn.classList.remove("done");
        if (label) label.textContent = original;
      }, 1600);
    });
  });

  /* ---------------------------------------------------------------- FAQ height animation */
  $$(".answers details").forEach((details) => {
    const summary = $("summary", details);
    const folding = $(".folding", details);
    if (!summary || !folding) return;
    summary.addEventListener("click", (event) => {
      if (reduceMotion.matches) return;
      event.preventDefault();
      if (details.open) {
        folding.style.height = folding.scrollHeight + "px";
        requestAnimationFrame(() => {
          folding.style.height = "0px";
        });
        const done = () => {
          details.open = false;
          folding.style.height = "";
          folding.removeEventListener("transitionend", done);
        };
        folding.addEventListener("transitionend", done);
      } else {
        details.open = true;
        folding.style.height = "0px";
        requestAnimationFrame(() => {
          folding.style.height = folding.scrollHeight + "px";
        });
        const done = () => {
          folding.style.height = "";
          folding.removeEventListener("transitionend", done);
        };
        folding.addEventListener("transitionend", done);
      }
    });
  });

  /* ---------------------------------------------------------------- docs nav highlight */
  const docNav = $(".doc-nav");
  if (docNav && "IntersectionObserver" in window) {
    const links = $$('a[href^="#"]', docNav);
    const map = new Map();
    links.forEach((a) => {
      const el = document.getElementById(a.getAttribute("href").slice(1));
      if (el) map.set(el, a);
    });
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const a = map.get(entry.target);
          if (!a) return;
          if (entry.isIntersecting) {
            links.forEach((l) => l.classList.toggle("active", l === a));
          }
        });
      },
      { rootMargin: "-20% 0px -70% 0px", threshold: 0 }
    );
    map.forEach((a, el) => io.observe(el));
  }
})();

/* Lantas community forum — topics, threads, replies and the post composer.
   Reading is open to everyone. Posting needs a signed-in account; the
   database enforces that with row-level security. */
(function () {
  "use strict";
  const Auth = window.LantasAuth;
  if (!Auth) return;
  const { client, $, $$, escapeHtml, timeAgo, friendlyError } = Auth;

  const listView = $("[data-forum-list]");
  const threadView = $("[data-forum-thread]");
  const formView = $("[data-forum-form]");
  if (!listView) return;

  const viewTabs = $$("[data-view]");
  const search = $("[data-forum-search]");
  const topicsEl = $("[data-topics]");
  const allEl = $("[data-all-posts]");
  const emptyEl = $("[data-forum-empty]");
  const threadEl = $("[data-thread]");
  const repliesEl = $("[data-replies]");
  const repliesHead = $("[data-replies-count]");
  const replyForm = $("[data-reply-form]");
  const replyGate = $("[data-reply-gate]");
  const newThreadForm = $("[data-new-thread-form]");
  const newThreadMsg = $("[data-new-thread-msg]");
  const replyMsg = $("[data-reply-msg]");

  const TOPICS = [
    {
      id: "question",
      name: "Question",
      desc: "Ask how something works in Lantas, or ask for help with a problem.",
    },
    {
      id: "issue",
      name: "Issue",
      desc: "Report a bug or something that broke. Add your version, your system and the steps.",
    },
    {
      id: "idea",
      name: "Idea",
      desc: "Share a feature or a fix you want to see next.",
    },
  ];
  const CATS = {};
  TOPICS.forEach((t) => { CATS[t.id] = t.name; });

  const MAX_FILES = 5;
  const MAX_FILE_SIZE = 5 * 1024 * 1024;
  const FILE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"];
  const MAX_TAGS = 4;
  const BUCKET = "forum-attachments";

  const state = { threads: [], view: "topics", query: "", thread: null, replies: [], user: null };

  function authorName(profile, fallback) {
    if (profile && (profile.display_name || profile.username)) return profile.display_name || profile.username;
    return fallback || "Member";
  }

  function initialOf(name) {
    const s = String(name || "").trim();
    return s ? s.charAt(0).toUpperCase() : "?";
  }

  function setMsg(el, text, kind) {
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      el.className = "form-msg";
      return;
    }
    el.hidden = false;
    el.className = "form-msg" + (kind ? " " + kind : "");
    el.textContent = text;
  }

  /* ------------------------------------------------------------ markdown */
  function inlineMd(s) {
    const codes = [];
    let out = s.replace(/`([^`\n]+)`/g, function (_, c) {
      codes.push(c);
      return "\u0001" + (codes.length - 1) + "\u0001";
    });
    out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(^|[^*\w])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a class="md-link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    out = out.replace(/\u0001(\d+)\u0001/g, function (_, n) { return "<code>" + codes[+n] + "</code>"; });
    return out;
  }

  function proseMd(raw) {
    const lines = escapeHtml(raw).replace(/\r\n?/g, "\n").split("\n");
    let html = "";
    let list = null;
    let para = [];

    function flushPara() {
      if (para.length) {
        html += "<p>" + para.map(inlineMd).join("<br>") + "</p>";
        para = [];
      }
    }
    function closeList() {
      if (list) {
        html += "</" + list + ">";
        list = null;
      }
    }

    lines.forEach(function (line) {
      const t = line.trim();
      if (!t) { flushPara(); closeList(); return; }
      const h = t.match(/^(#{1,3})\s+(.*)$/);
      if (h) {
        flushPara(); closeList();
        const lvl = Math.min(h[1].length + 2, 5);
        html += "<h" + lvl + ">" + inlineMd(h[2]) + "</h" + lvl + ">";
        return;
      }
      const q = t.match(/^&gt;\s?(.*)$/);
      if (q) { flushPara(); closeList(); html += "<blockquote>" + inlineMd(q[1]) + "</blockquote>"; return; }
      const ul = t.match(/^[-*]\s+(.*)$/);
      if (ul) {
        flushPara();
        if (list !== "ul") { closeList(); html += "<ul>"; list = "ul"; }
        html += "<li>" + inlineMd(ul[1]) + "</li>";
        return;
      }
      const ol = t.match(/^\d+[.)]\s+(.*)$/);
      if (ol) {
        flushPara();
        if (list !== "ol") { closeList(); html += "<ol>"; list = "ol"; }
        html += "<li>" + inlineMd(ol[1]) + "</li>";
        return;
      }
      closeList();
      para.push(t);
    });
    flushPara();
    closeList();
    return html;
  }

  function renderMarkdown(src) {
    const text = String(src == null ? "" : src).replace(/\r\n?/g, "\n");
    const parts = text.split(/```/);
    let html = "";
    parts.forEach(function (part, i) {
      if (i % 2 === 1) {
        const code = part.replace(/^[\w+-]*\n/, "").replace(/\n$/, "");
        html += '<pre class="md-code"><code>' + escapeHtml(code) + "</code></pre>";
      } else {
        html += proseMd(part);
      }
    });
    return html;
  }

  /* ------------------------------------------------------------ tags + files */
  function normaliseTag(raw) {
    return String(raw || "")
      .trim()
      .replace(/^#+/, "")
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9_-]/g, "")
      .slice(0, 20);
  }

  function tagsHtml(tags) {
    if (!Array.isArray(tags) || !tags.length) return "";
    return '<div class="post-tags">' + tags.map(function (t) {
      return '<span class="tag">' + escapeHtml(t) + "</span>";
    }).join("") + "</div>";
  }

  function safeUrl(url) {
    return typeof url === "string" && /^https:\/\//.test(url) ? url : "";
  }

  function attachmentsHtml(list) {
    if (!Array.isArray(list) || !list.length) return "";
    const items = list.map(function (a) {
      const url = safeUrl(a && a.url);
      if (!url) return "";
      const name = escapeHtml(a.name || "file");
      if (String(a.type || "").indexOf("image/") === 0) {
        return '<a class="attachment-img" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"><img src="' + escapeHtml(url) + '" alt="' + name + '" loading="lazy"></a>';
      }
      return '<a class="attachment-file" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-file"/></svg><span>' + name + "</span></a>";
    }).join("");
    return items ? '<div class="attachments">' + items + "</div>" : "";
  }

  /* One manager for the composer files and one for the reply files. */
  function attachManager(cfg) {
    const files = [];

    function count() {
      if (cfg.countEl) cfg.countEl.textContent = files.length + " / " + MAX_FILES + " files";
    }

    function render() {
      if (!cfg.listEl) return;
      cfg.listEl.hidden = files.length === 0;
      cfg.listEl.innerHTML = files.map(function (f) {
        const thumb = f.preview
          ? '<img src="' + f.preview + '" alt="">'
          : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-file"/></svg>';
        return (
          '<span class="attach-chip">' + thumb +
          '<span class="attach-name">' + escapeHtml(f.file.name) + "</span>" +
          '<span class="attach-size">' + Math.max(1, Math.round(f.file.size / 1024)) + " KB</span>" +
          '<button type="button" data-remove-file="' + f.id + '" aria-label="Remove ' + escapeHtml(f.file.name) + '"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-x"/></svg></button>' +
          "</span>"
        );
      }).join("");
      count();
    }

    function remove(id) {
      const i = files.findIndex(function (f) { return f.id === id; });
      if (i < 0) return;
      if (files[i].preview) URL.revokeObjectURL(files[i].preview);
      files.splice(i, 1);
      render();
    }

    function add(list) {
      let rejected = "";
      Array.from(list || []).forEach(function (file) {
        if (rejected) return;
        if (files.length >= MAX_FILES) { rejected = "You can add up to " + MAX_FILES + " files."; return; }
        if (FILE_TYPES.indexOf(file.type) < 0) { rejected = "Only PNG, JPG, WebP, GIF and PDF files are allowed."; return; }
        if (file.size > MAX_FILE_SIZE) { rejected = "Each file must be 5 MB or smaller."; return; }
        files.push({
          id: Math.random().toString(36).slice(2) + Date.now(),
          file: file,
          preview: file.type.indexOf("image/") === 0 ? URL.createObjectURL(file) : "",
        });
      });
      render();
      if (cfg.msg) setMsg(cfg.msg, rejected, "err");
      return !rejected;
    }

    function clear() {
      files.forEach(function (f) { if (f.preview) URL.revokeObjectURL(f.preview); });
      files.length = 0;
      render();
    }

    if (cfg.input) {
      cfg.input.addEventListener("change", function () {
        add(cfg.input.files);
        cfg.input.value = "";
      });
    }
    if (cfg.pickBtn && cfg.input) {
      cfg.pickBtn.addEventListener("click", function () { cfg.input.click(); });
    }
    if (cfg.listEl) {
      cfg.listEl.addEventListener("click", function (event) {
        const btn = event.target.closest("[data-remove-file]");
        if (btn) remove(btn.dataset.removeFile);
      });
    }
    if (cfg.dropZone) {
      ["dragenter", "dragover"].forEach(function (name) {
        cfg.dropZone.addEventListener(name, function (event) {
          event.preventDefault();
          cfg.dropZone.classList.add("is-dragging");
        });
      });
      ["dragleave", "drop"].forEach(function (name) {
        cfg.dropZone.addEventListener(name, function (event) {
          event.preventDefault();
          cfg.dropZone.classList.remove("is-dragging");
        });
      });
      cfg.dropZone.addEventListener("drop", function (event) {
        if (event.dataTransfer && event.dataTransfer.files) add(event.dataTransfer.files);
      });
    }
    if (cfg.pasteEl) {
      cfg.pasteEl.addEventListener("paste", function (event) {
        const items = event.clipboardData && event.clipboardData.files;
        if (items && items.length) add(items);
      });
    }

    count();
    return { files: files, add: add, clear: clear };
  }

  async function uploadFiles(files) {
    const out = [];
    if (!files.length) return { list: out, error: null };
    const uid = state.user ? state.user.id : "unknown";
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const safe = String(f.file.name || "file").replace(/[^\w.\-]+/g, "_").slice(-60) || "file";
      const path = uid + "/" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8) + "/" + safe;
      const res = await client.storage.from(BUCKET).upload(path, f.file, { contentType: f.file.type, upsert: false });
      if (res.error) return { list: out, error: res.error };
      const pub = client.storage.from(BUCKET).getPublicUrl(path);
      out.push({
        name: f.file.name,
        path: path,
        type: f.file.type,
        size: f.file.size,
        url: (pub && pub.data && pub.data.publicUrl) || "",
      });
    }
    return { list: out, error: null };
  }

  async function removeUploaded(list) {
    const paths = (list || []).map(function (a) { return a.path; }).filter(Boolean);
    if (!paths.length) return;
    try { await client.storage.from(BUCKET).remove(paths); } catch (error) { /* best effort */ }
  }

  /* ------------------------------------------------------------ views */
  function show(view) {
    listView.hidden = view !== "list";
    if (threadView) threadView.hidden = view !== "thread";
    if (formView) formView.hidden = view !== "form";
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  function filtered() {
    const q = state.query.trim().toLowerCase();
    return state.threads.filter(function (t) {
      if (!q) return true;
      const hay = String(t.title) + " " + String(t.body) + " " + (Array.isArray(t.tags) ? t.tags.join(" ") : "");
      return hay.toLowerCase().includes(q);
    });
  }

  function renderViews() {
    viewTabs.forEach(function (b) {
      b.setAttribute("aria-selected", b.dataset.view === state.view ? "true" : "false");
    });
    if (topicsEl) topicsEl.hidden = state.view !== "topics";
    if (allEl) allEl.hidden = state.view !== "all";
  }

  function threadLink(t) {
    const replies = Array.isArray(t.forum_replies) && t.forum_replies[0] ? t.forum_replies[0].count : 0;
    return (
      '<a class="post-row" href="#t-' + encodeURIComponent(t.id) + '" data-thread-id="' + escapeHtml(t.id) + '">' +
      '<span class="post-row-main">' + (replies > 0 ? '<span class="post-row-replies" title="' + replies + (replies === 1 ? " reply" : " replies") + '">' + replies + "</span>" : "") +
      '<span class="post-row-title">' + escapeHtml(t.title) + "</span></span>" +
      '<span class="post-row-time">' + escapeHtml(timeAgo(t.created_at)) + "</span>" +
      "</a>"
    );
  }

  function renderTopics(rows) {
    if (!topicsEl) return;
    if (!state.threads.length) {
      topicsEl.innerHTML =
        '<div class="topic-card topic-card-empty">' +
        '<div class="topic-card-copy"><h2>No posts yet</h2><p>Start the first thread. Press Post and tell the community what you need help with.</p></div>' +
        "</div>";
      return;
    }
    topicsEl.innerHTML = TOPICS.map(function (topic) {
      const list = rows.filter(function (t) { return t.category === topic.id; });
      const items = list.slice(0, 6).map(threadLink).join("");
      const more = list.length > 6 ? '<p class="topic-more">+' + (list.length - 6) + " more in All posts</p>" : "";
      const counts = {};
      state.threads.forEach(function (t) {
        if (t.category !== topic.id) return;
        (Array.isArray(t.tags) ? t.tags : []).forEach(function (tag) { counts[tag] = (counts[tag] || 0) + 1; });
      });
      const topicTags = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); }).slice(0, 10);
      const tagsBlock = topicTags.length
        ? '<div class="topic-tags">' + topicTags.map(function (tag) {
            return '<button type="button" data-tag-search="' + escapeHtml(tag) + '">' + escapeHtml(tag) + "</button>";
          }).join("") + "</div>"
        : "";
      return (
        '<section class="topic-card topic-' + topic.id + '">' +
        '<div class="topic-card-copy">' +
        "<h2>" + escapeHtml(topic.name) + "s</h2>" +
        "<p>" + escapeHtml(topic.desc) + "</p>" +
        tagsBlock +
        "</div>" +
        '<div class="topic-card-posts">' +
        (items || '<p class="topic-empty">No ' + escapeHtml(topic.name.toLowerCase()) + " threads yet.</p>") +
        more +
        "</div>" +
        "</section>"
      );
    }).join("");
  }

  function renderAll(rows) {
    if (!allEl) return;
    if (!rows.length) {
      allEl.innerHTML = "";
      return;
    }
    allEl.innerHTML = rows.map(function (t) {
      const replies = Array.isArray(t.forum_replies) && t.forum_replies[0] ? t.forum_replies[0].count : 0;
      const tagLine = Array.isArray(t.tags) && t.tags.length
        ? '<span class="thread-tags">' + t.tags.map(function (tag) { return "<span>#" + escapeHtml(tag) + "</span>"; }).join("") + "</span>"
        : "";
      return (
        '<a class="thread-item" href="#t-' + encodeURIComponent(t.id) + '" data-thread-id="' + escapeHtml(t.id) + '">' +
        '<span class="thread-item-main">' +
        '<span class="cat ' + escapeHtml(t.category) + '">' + escapeHtml(CATS[t.category] || t.category) + "</span>" +
        '<span class="thread-title">' + escapeHtml(t.title) + "</span>" +
        '<span class="thread-meta">' + escapeHtml(authorName(t.profiles)) + " · " + escapeHtml(timeAgo(t.created_at)) + "</span>" +
        tagLine +
        "</span>" +
        '<span class="thread-replies">' + replies + (replies === 1 ? " reply" : " replies") + "</span>" +
        "</a>"
      );
    }).join("");
  }

  function renderList() {
    const rows = filtered();
    renderViews();
    renderTopics(rows);
    renderAll(rows);
    if (emptyEl) {
      if (!state.threads.length || !rows.length) {
        emptyEl.hidden = false;
        emptyEl.textContent = state.threads.length
          ? "No threads match that search. Try another word."
          : "No threads yet. Press Post and start the first one.";
      } else {
        emptyEl.hidden = true;
      }
    }
  }

  function authorBlock(name, iso, extra) {
    return (
      '<div class="post-author">' +
      '<span class="avatar" aria-hidden="true">' + escapeHtml(initialOf(name)) + "</span>" +
      '<span class="post-author-text"><b>' + escapeHtml(name) + "</b><span>" + escapeHtml(timeAgo(iso)) + "</span></span>" +
      (extra || "") +
      "</div>"
    );
  }

  function renderThread() {
    const t = state.thread;
    if (!t || !threadEl) return;
    const mine = state.user && t.user_id === state.user.id;
    const name = authorName(t.profiles, t.author);
    threadEl.innerHTML =
      '<header class="topic-head">' +
      '<span class="cat ' + escapeHtml(t.category) + '">' + escapeHtml(CATS[t.category] || t.category) + "</span>" +
      '<h1 class="topic-title">' + escapeHtml(t.title) + "</h1>" +
      authorBlock(name, t.created_at, mine ? '<button type="button" class="text-link post-delete" data-delete-thread="' + escapeHtml(t.id) + '">Delete</button>' : "") +
      tagsHtml(t.tags) +
      "</header>" +
      '<div class="md-body">' + renderMarkdown(t.body) + "</div>" +
      attachmentsHtml(t.attachments);

    if (repliesHead) repliesHead.textContent = state.replies.length ? state.replies.length + (state.replies.length === 1 ? " reply" : " replies") : "Replies";

    if (repliesEl) {
      if (!state.replies.length) {
        repliesEl.innerHTML = '<p class="reply-empty">No replies yet. Be the first to answer.</p>';
      } else {
        repliesEl.innerHTML = state.replies.map(function (r) {
          const own = state.user && r.user_id === state.user.id;
          const rname = authorName(r.profiles);
          return (
            '<article class="forum-post">' +
            authorBlock(rname, r.created_at, own ? '<button type="button" class="text-link post-delete" data-delete-reply="' + escapeHtml(r.id) + '">Delete</button>' : "") +
            '<div class="md-body">' + renderMarkdown(r.body) + "</div>" +
            attachmentsHtml(r.attachments) +
            "</article>"
          );
        }).join("");
      }
    }
    if (replyForm) replyForm.hidden = !state.user;
    if (replyGate) replyGate.hidden = Boolean(state.user);
  }

  async function loadThreads() {
    if (!client) {
      if (emptyEl) {
        emptyEl.hidden = false;
        emptyEl.textContent = "The forum cannot load right now. Reload the page and try again.";
      }
      return;
    }
    const { data, error } = await client
      .from("forum_threads")
      .select("id,title,body,category,tags,created_at,user_id,profiles(display_name,username),forum_replies(count)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      if (emptyEl) {
        emptyEl.hidden = false;
        emptyEl.textContent = "Could not load threads: " + friendlyError(error);
      }
      return;
    }
    state.threads = data || [];
    renderList();
  }

  async function loadThread(id) {
    const { data, error } = await client
      .from("forum_threads")
      .select("id,title,body,category,tags,attachments,created_at,user_id,profiles(display_name,username)")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      location.hash = "";
      return;
    }
    state.thread = data;
    const { data: replies } = await client
      .from("forum_replies")
      .select("id,body,attachments,created_at,user_id,profiles(display_name,username)")
      .eq("thread_id", id)
      .order("created_at", { ascending: true });
    state.replies = replies || [];
    renderThread();
    show("thread");
  }

  async function route() {
    const hash = location.hash || "";
    if (hash === "#new") {
      if (!state.user) {
        location.href = "signup.html?next=forum.html";
        return;
      }
      show("form");
      return;
    }
    const match = hash.match(/^#t-(.+)$/);
    if (match) {
      await loadThread(decodeURIComponent(match[1]));
      return;
    }
    show("list");
  }

  /* ------------------------------------------------------------ list events */
  viewTabs.forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.view = btn.dataset.view || "topics";
      renderList();
    });
  });
  if (search) {
    search.addEventListener("input", function () {
      state.query = search.value || "";
      renderList();
    });
  }
  if (topicsEl) {
    topicsEl.addEventListener("click", function (event) {
      const tagBtn = event.target.closest("[data-tag-search]");
      if (!tagBtn) return;
      const tag = tagBtn.dataset.tagSearch || "";
      state.query = tag;
      state.view = "all";
      if (search) search.value = tag;
      renderList();
    });
  }
  $$("[data-new-thread]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (!state.user) {
        location.href = "signup.html?next=forum.html";
        return;
      }
      setMsg(newThreadMsg, "");
      location.hash = "#new";
    });
  });
  $$("[data-back-to-list]").forEach(function (btn) {
    btn.addEventListener("click", function () { location.hash = ""; });
  });

  /* ------------------------------------------------------------ composer */
  const bodyInput = $("#nt-body");
  const titleInput = $("#nt-title");
  const countEl = $("[data-nt-count]");
  const previewEl = $("[data-nt-preview]");
  const submitBtn = $("[data-nt-submit]");
  const editorTabs = $$("[data-nt-tab]");
  const composeBox = $(".compose-box", newThreadForm);
  const composerAttach = attachManager({
    input: $("[data-file-input]"),
    listEl: $("[data-attach-list]"),
    countEl: $("[data-attach-count]"),
    pickBtn: $("[data-pick-files]"),
    dropZone: composeBox,
    pasteEl: bodyInput,
    msg: newThreadMsg,
  });

  const tagChips = $("[data-tag-chips]");
  const tagInput = $("[data-tag-input]");
  let tags = [];

  function renderTagChips() {
    if (!tagChips) return;
    tagChips.innerHTML = tags.map(function (t, i) {
      return (
        '<span class="tag">' + escapeHtml(t) +
        '<button type="button" data-remove-tag="' + i + '" aria-label="Remove tag ' + escapeHtml(t) + '"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-x"/></svg></button>' +
        "</span>"
      );
    }).join("");
  }

  function addTag(raw) {
    const t = normaliseTag(raw);
    if (!t || t.length < 2) return false;
    if (tags.indexOf(t) >= 0) return false;
    if (tags.length >= MAX_TAGS) {
      setMsg(newThreadMsg, "You can add up to " + MAX_TAGS + " tags.", "err");
      return false;
    }
    tags.push(t);
    renderTagChips();
    return true;
  }

  function flushTagInput() {
    if (!tagInput) return;
    const raw = tagInput.value;
    if (raw.trim()) addTag(raw);
    tagInput.value = "";
  }

  if (tagInput) {
    tagInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        if (tagInput.value.trim()) flushTagInput();
        else if (!tagInput.value) { /* nothing to add */ }
      } else if (event.key === "Backspace" && !tagInput.value && tags.length) {
        tags.pop();
        renderTagChips();
      }
    });
    tagInput.addEventListener("blur", flushTagInput);
  }
  if (tagChips) {
    tagChips.addEventListener("click", function (event) {
      const btn = event.target.closest("[data-remove-tag]");
      if (!btn) return;
      const i = Number(btn.dataset.removeTag);
      if (i >= 0 && i < tags.length) {
        tags.splice(i, 1);
        renderTagChips();
      }
    });
  }

  function refreshCompose() {
    const title = (titleInput && titleInput.value || "").trim();
    const body = (bodyInput && bodyInput.value || "");
    if (countEl) countEl.textContent = String(body.length);
    if (submitBtn) submitBtn.disabled = title.length < 4 || body.trim().length < 4;
    if (previewEl && !previewEl.hidden) {
      previewEl.innerHTML = body.trim() ? renderMarkdown(body) : '<p class="reply-empty">Nothing to preview yet.</p>';
    }
  }

  function selectEditorTab(name) {
    const preview = name === "preview";
    editorTabs.forEach(function (t) {
      t.setAttribute("aria-selected", t.dataset.ntTab === (preview ? "preview" : "write") ? "true" : "false");
    });
    if (bodyInput) bodyInput.hidden = preview;
    if (previewEl) {
      previewEl.hidden = !preview;
      if (preview) previewEl.innerHTML = (bodyInput && bodyInput.value.trim()) ? renderMarkdown(bodyInput.value) : '<p class="reply-empty">Nothing to preview yet.</p>';
    }
  }
  editorTabs.forEach(function (t) {
    t.addEventListener("click", function () { selectEditorTab(t.dataset.ntTab); });
  });

  function wrapSelection(before, after, placeholder) {
    if (!bodyInput) return;
    const start = bodyInput.selectionStart || 0;
    const end = bodyInput.selectionEnd || 0;
    const value = bodyInput.value;
    const picked = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + before + picked + after + value.slice(end);
    bodyInput.value = next;
    bodyInput.focus();
    const a = start + before.length;
    bodyInput.setSelectionRange(a, a + picked.length);
    refreshCompose();
  }

  function prefixLine(prefix) {
    if (!bodyInput) return;
    const start = bodyInput.selectionStart || 0;
    const value = bodyInput.value;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    bodyInput.value = value.slice(0, lineStart) + prefix + value.slice(lineStart);
    const pos = start + prefix.length;
    bodyInput.focus();
    bodyInput.setSelectionRange(pos, pos);
    refreshCompose();
  }

  $$("[data-md]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const kind = btn.dataset.md;
      if (kind === "bold") wrapSelection("**", "**", "bold text");
      else if (kind === "italic") wrapSelection("*", "*", "italic text");
      else if (kind === "code") wrapSelection("`", "`", "code");
      else if (kind === "link") wrapSelection("[", "](https://)", "link text");
      else if (kind === "h") prefixLine("## ");
      else if (kind === "list") prefixLine("- ");
    });
  });

  if (bodyInput) bodyInput.addEventListener("input", refreshCompose);
  if (titleInput) titleInput.addEventListener("input", refreshCompose);
  refreshCompose();

  if (newThreadForm) {
    newThreadForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!state.user) {
        location.href = "signup.html?next=forum.html";
        return;
      }
      flushTagInput();
      const category = ($("[name=category]", newThreadForm) || {}).value || "question";
      const title = (($("[name=title]", newThreadForm) || {}).value || "").trim();
      const body = (($("[name=body]", newThreadForm) || {}).value || "").trim();
      if (title.length < 4) return setMsg(newThreadMsg, "Give the post a title with at least 4 characters.", "err");
      if (body.length < 4) return setMsg(newThreadMsg, "Write a little more in the body.", "err");
      if (submitBtn) submitBtn.disabled = true;
      setMsg(newThreadMsg, "Posting…");
      let uploaded = [];
      if (composerAttach.files.length) {
        setMsg(newThreadMsg, "Uploading " + composerAttach.files.length + " file(s)…");
        const up = await uploadFiles(composerAttach.files);
        if (up.error) {
          if (submitBtn) submitBtn.disabled = false;
          await removeUploaded(up.list);
          return setMsg(newThreadMsg, "Could not upload a file: " + friendlyError(up.error), "err");
        }
        uploaded = up.list;
      }
      const { data, error } = await client
        .from("forum_threads")
        .insert({ category, title, body, tags: tags, attachments: uploaded })
        .select("id")
        .single();
      if (submitBtn) submitBtn.disabled = false;
      if (error) {
        await removeUploaded(uploaded);
        return setMsg(newThreadMsg, friendlyError(error), "err");
      }
      newThreadForm.reset();
      tags = [];
      renderTagChips();
      composerAttach.clear();
      setMsg(newThreadMsg, "");
      if (previewEl) previewEl.hidden = true;
      if (bodyInput) bodyInput.hidden = false;
      selectEditorTab("write");
      refreshCompose();
      await loadThreads();
      location.hash = "#t-" + encodeURIComponent(data.id);
    });
  }

  /* ------------------------------------------------------------ replies */
  const replyBody = $("#reply-body");
  const replyCount = $("[data-reply-count]");
  const replyAttach = replyForm
    ? attachManager({
        input: $("[data-reply-file-input]"),
        listEl: $("[data-reply-attach-list]"),
        countEl: $("[data-reply-attach-count]"),
        pickBtn: $("[data-reply-pick]"),
        dropZone: $(".compose-box", replyForm),
        pasteEl: replyBody,
        msg: replyMsg,
      })
    : null;
  if (replyBody) {
    replyBody.addEventListener("input", function () {
      if (replyCount) replyCount.textContent = String((replyBody.value || "").length);
    });
  }

  if (replyForm) {
    replyForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!state.user || !state.thread) return;
      const box = $("[name=body]", replyForm);
      const body = ((box && box.value) || "").trim();
      if (!body) return setMsg(replyMsg, "Write a reply first.", "err");
      const button = $("button[type=submit]", replyForm);
      if (button) button.disabled = true;
      setMsg(replyMsg, "Posting…");
      let uploaded = [];
      if (replyAttach && replyAttach.files.length) {
        setMsg(replyMsg, "Uploading " + replyAttach.files.length + " file(s)…");
        const up = await uploadFiles(replyAttach.files);
        if (up.error) {
          if (button) button.disabled = false;
          await removeUploaded(up.list);
          return setMsg(replyMsg, "Could not upload a file: " + friendlyError(up.error), "err");
        }
        uploaded = up.list;
      }
      const { error } = await client.from("forum_replies").insert({ thread_id: state.thread.id, body, attachments: uploaded });
      if (button) button.disabled = false;
      if (error) {
        await removeUploaded(uploaded);
        return setMsg(replyMsg, friendlyError(error), "err");
      }
      replyForm.reset();
      if (replyAttach) replyAttach.clear();
      if (replyCount) replyCount.textContent = "0";
      setMsg(replyMsg, "");
      await loadThread(state.thread.id);
    });
  }

  document.addEventListener("click", async function (event) {
    const delThread = event.target.closest("[data-delete-thread]");
    if (delThread) {
      if (!window.confirm("Delete this thread and its replies?")) return;
      const { error } = await client.from("forum_threads").delete().eq("id", delThread.dataset.deleteThread);
      if (error) return window.alert(friendlyError(error));
      state.thread = null;
      await loadThreads();
      location.hash = "";
      return;
    }
    const delReply = event.target.closest("[data-delete-reply]");
    if (delReply && state.thread) {
      const { error } = await client.from("forum_replies").delete().eq("id", delReply.dataset.deleteReply);
      if (error) return window.alert(friendlyError(error));
      await loadThread(state.thread.id);
    }
  });

  window.addEventListener("hashchange", route);

  /* ------------------------------------------------------------ boot */
  (async function boot() {
    if (client) {
      try {
        const { data } = await client.auth.getSession();
        state.user = (data && data.session && data.session.user) || null;
        client.auth.onAuthStateChange(function (_e, session) {
          state.user = (session && session.user) || null;
          if (state.thread) renderThread();
        });
      } catch (error) {
        state.user = null;
      }
    }
    await loadThreads();
    await route();
  })();
})();

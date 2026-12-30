/* Lantas community forum — threads, replies and the new-thread form.
   Reading is open to everyone. Posting needs a signed-in account; the
   database enforces that with row-level security. */
(function () {
  "use strict";
  const Auth = window.LantasAuth;
  if (!Auth) return;
  const { client, $, $$, escapeHtml, timeAgo, friendlyError, getUser } = Auth;

  const listView = $("[data-forum-list]");
  const threadView = $("[data-forum-thread]");
  const formView = $("[data-forum-form]");
  if (!listView) return;

  const filters = $$("[data-filter]");
  const search = $("[data-forum-search]");
  const listEl = $("[data-threads]");
  const emptyEl = $("[data-forum-empty]");
  const threadEl = $("[data-thread]");
  const repliesEl = $("[data-replies]");
  const replyForm = $("[data-reply-form]");
  const replyGate = $("[data-reply-gate]");
  const newThreadForm = $("[data-new-thread-form]");
  const newThreadMsg = $("[data-new-thread-msg]");
  const replyMsg = $("[data-reply-msg]");

  const CATS = { question: "Question", issue: "Issue", idea: "Idea" };
  const state = { threads: [], filter: "all", query: "", thread: null, replies: [], user: null, openComposer: false };

  function authorName(profile, fallback) {
    if (profile && (profile.display_name || profile.username)) return profile.display_name || profile.username;
    return fallback || "Member";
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

  function show(view) {
    listView.hidden = view !== "list";
    if (threadView) threadView.hidden = view !== "thread";
    if (formView) formView.hidden = view !== "form";
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  function renderFilters() {
    filters.forEach((b) => b.setAttribute("aria-pressed", b.dataset.filter === state.filter ? "true" : "false"));
  }

  function renderList() {
    if (!listEl) return;
    const q = state.query.trim().toLowerCase();
    const rows = state.threads.filter((t) => {
      if (state.filter !== "all" && t.category !== state.filter) return false;
      if (q && !(String(t.title) + " " + String(t.body)).toLowerCase().includes(q)) return false;
      return true;
    });
    if (!rows.length) {
      listEl.innerHTML = "";
      if (emptyEl) {
        emptyEl.hidden = false;
        emptyEl.textContent = state.threads.length
          ? "No threads match that filter. Try another one."
          : "No threads yet. Start the first one.";
      }
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    listEl.innerHTML = rows
      .map((t) => {
        const replies = Array.isArray(t.forum_replies) && t.forum_replies[0] ? t.forum_replies[0].count : 0;
        const author = authorName(t.profiles);
        return (
          '<a class="thread-item" href="#t-' + encodeURIComponent(t.id) + '" data-thread-id="' + escapeHtml(t.id) + '">' +
          '<span><span class="cat ' + escapeHtml(t.category) + '">' + escapeHtml(CATS[t.category] || t.category) + "</span>" +
          '<span class="thread-title" style="display:block;margin-top:8px">' + escapeHtml(t.title) + "</span>" +
          '<span class="thread-meta" style="margin-top:8px">' + escapeHtml(author) + " · " + escapeHtml(timeAgo(t.created_at)) + "</span></span>" +
          '<span class="thread-replies">' + replies + (replies === 1 ? " reply" : " replies") + "</span>" +
          "</a>"
        );
      })
      .join("");
  }

  function renderThread() {
    const t = state.thread;
    if (!t || !threadEl) return;
    const mine = state.user && t.user_id === state.user.id;
    threadEl.innerHTML =
      '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between">' +
      '<span class="cat ' + escapeHtml(t.category) + '">' + escapeHtml(CATS[t.category] || t.category) + "</span>" +
      (mine ? '<button type="button" class="text-link" style="font-size:13px" data-delete-thread="' + escapeHtml(t.id) + '">Delete thread</button>' : "") +
      "</div>" +
      '<h2 style="font-size:clamp(1.7rem,3vw,2.5rem);font-weight:560;letter-spacing:-.05em;line-height:1.1;margin-top:14px">' + escapeHtml(t.title) + "</h2>" +
      '<p class="thread-meta" style="margin-top:10px"><b style="color:#e6e7ee;font-family:var(--sans);font-size:13.5px;letter-spacing:-.02em">' + escapeHtml(authorName(t.profiles, t.author)) + "</b> · " + escapeHtml(timeAgo(t.created_at)) + "</p>" +
      '<div class="thread-body">' + escapeHtml(t.body) + "</div>";

    if (repliesEl) {
      if (!state.replies.length) {
        repliesEl.innerHTML = '<p class="forum-empty" style="margin-top:8px">No replies yet. Be the first to answer.</p>';
      } else {
        repliesEl.innerHTML = state.replies
          .map((r) => {
            const own = state.user && r.user_id === state.user.id;
            return (
              '<div class="reply">' +
              '<div class="reply-meta"><b>' + escapeHtml(authorName(r.profiles)) + "</b><span>" + escapeHtml(timeAgo(r.created_at)) + "</span>" +
              (own ? '<button type="button" class="text-link" style="font-size:12px;margin-left:auto" data-delete-reply="' + escapeHtml(r.id) + '">Delete</button>' : "") +
              "</div>" +
              '<div class="reply-body">' + escapeHtml(r.body) + "</div>" +
              "</div>"
            );
          })
          .join("");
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
      .select("id,title,body,category,created_at,user_id,profiles(display_name,username),forum_replies(count)")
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
      .select("id,title,body,category,created_at,user_id,profiles(display_name,username)")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      location.hash = "";
      return;
    }
    state.thread = data;
    const { data: replies } = await client
      .from("forum_replies")
      .select("id,body,created_at,user_id,profiles(display_name,username)")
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

  /* ------------------------------------------------------------ events */
  filters.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter || "all";
      renderFilters();
      renderList();
    });
  });
  if (search) {
    search.addEventListener("input", () => {
      state.query = search.value || "";
      renderList();
    });
  }

  $$("[data-new-thread]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.user) {
        location.href = "signup.html?next=forum.html";
        return;
      }
      setMsg(newThreadMsg, "");
      location.hash = "#new";
    });
  });

  $$("[data-back-to-list]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.hash = "";
    });
  });

  if (newThreadForm) {
    newThreadForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!state.user) {
        location.href = "signup.html?next=forum.html";
        return;
      }
      const category = ($("[name=category]", newThreadForm) || {}).value || "question";
      const title = (($("[name=title]", newThreadForm) || {}).value || "").trim();
      const body = (($("[name=body]", newThreadForm) || {}).value || "").trim();
      if (title.length < 4) return setMsg(newThreadMsg, "Give the thread a title with at least 4 characters.", "err");
      if (body.length < 4) return setMsg(newThreadMsg, "Write a little more in the body.", "err");
      const button = $("button[type=submit]", newThreadForm);
      if (button) button.disabled = true;
      setMsg(newThreadMsg, "Posting…");
      const { data, error } = await client
        .from("forum_threads")
        .insert({ category, title, body })
        .select("id")
        .single();
      if (button) button.disabled = false;
      if (error) return setMsg(newThreadMsg, friendlyError(error), "err");
      newThreadForm.reset();
      setMsg(newThreadMsg, "");
      await loadThreads();
      location.hash = "#t-" + encodeURIComponent(data.id);
    });
  }

  if (replyForm) {
    replyForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!state.user || !state.thread) return;
      const box = $("[name=body]", replyForm);
      const body = ((box && box.value) || "").trim();
      if (!body) return setMsg(replyMsg, "Write a reply first.", "err");
      const button = $("button[type=submit]", replyForm);
      if (button) button.disabled = true;
      setMsg(replyMsg, "Posting…");
      const { error } = await client.from("forum_replies").insert({ thread_id: state.thread.id, body });
      if (button) button.disabled = false;
      if (error) return setMsg(replyMsg, friendlyError(error), "err");
      replyForm.reset();
      setMsg(replyMsg, "");
      await loadThread(state.thread.id);
      const t = $("[data-thread]");
      if (t) t.scrollIntoView({ block: "start" });
    });
  }

  document.addEventListener("click", async (event) => {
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
    renderFilters();
    if (client) {
      try {
        const { data } = await client.auth.getSession();
        state.user = (data && data.session && data.session.user) || null;
        client.auth.onAuthStateChange((_e, session) => {
          state.user = (session && session.user) || null;
          renderThread();
        });
      } catch (error) {
        state.user = null;
      }
    }
    await loadThreads();
    await route();
  })();
})();

/* Lantas accounts — Supabase client, session helpers and shared UI bits.
   Uses the public (publishable) key. RLS policies protect every row. */
(function () {
  "use strict";

  const SUPABASE_URL = "https://htcrvyjxmkgdoczfelbl.supabase.co";
  const SUPABASE_KEY = "sb_publishable_UojoEKFg9OSc9Lu3WQj1jQ_pCtzG5Vt";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let client = null;
  if (window.supabase && typeof window.supabase.createClient === "function") {
    try {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
    } catch (error) {
      client = null;
    }
  }

  const PROVIDER_NAMES = { google: "Google", github: "GitHub", apple: "Apple", azure: "Microsoft" };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function timeAgo(iso) {
    const then = new Date(iso).getTime();
    if (!isFinite(then)) return "";
    const diff = Math.max(0, Date.now() - then);
    const min = Math.floor(diff / 60000);
    if (min < 1) return "just now";
    if (min < 60) return min + " min ago";
    const hours = Math.floor(min / 60);
    if (hours < 24) return hours + (hours === 1 ? " hour ago" : " hours ago");
    const days = Math.floor(hours / 24);
    if (days < 30) return days + (days === 1 ? " day ago" : " days ago");
    return new Date(then).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  /* Turns Supabase errors into a short, plain sentence. */
  function friendlyError(error, provider) {
    const raw = String((error && (error.message || error.error_description || error.msg)) || error || "");
    const low = raw.toLowerCase();
    const name = provider ? PROVIDER_NAMES[provider] || provider : "";
    if (!client) return "Accounts are unavailable right now. Reload the page and try again.";
    if (low.includes("not enabled") || low.includes("unsupported provider") || low.includes("provider is not enabled")) {
      return name + " sign-in is not switched on yet. Use your email and password for now.";
    }
    if (low.includes("invalid login credentials")) return "That email and password do not match an account.";
    if (low.includes("email not confirmed")) return "Confirm your email address first, then sign in.";
    if (low.includes("user already registered") || low.includes("already been registered")) return "An account with that email already exists. Sign in instead.";
    if (low.includes("password should be at least") || low.includes("password is too short")) return "Use a password with at least 8 characters.";
    if (low.includes("unable to validate email") || low.includes("invalid email")) return "That email address does not look right.";
    if (low.includes("rate limit") || low.includes("too many")) return "Too many tries. Wait a minute and try again.";
    if (low.includes("duplicate key") || low.includes("profiles_username_key")) return "That username is already taken.";
    if (low.includes("row-level security") || low.includes("permission denied")) return "You do not have permission to do that. Sign in and try again.";
    if (low.includes("failed to fetch") || low.includes("networkerror")) return "Could not reach the server. Check your connection and try again.";
    if (low.includes("check constraint") || low.includes("violates check")) return "Some of the text is too short or too long. Check the limits and try again.";
    return raw || "Something went wrong. Try again.";
  }

  async function getUser() {
    if (!client) {
      const stored = storedSession();
      return (stored && stored.user) || null;
    }
    try {
      const { data } = await client.auth.getSession();
      return (data && data.session && data.session.user) || null;
    } catch (error) {
      return null;
    }
  }

  async function signOut() {
    if (!client) return;
    try {
      await client.auth.signOut();
    } catch (error) {
      /* already signed out */
    }
  }

  /* Every page has a Sign in / Account pill in the top bar. */
  function paintNav(user) {
    $$("[data-auth-link]").forEach((link) => {
      link.setAttribute("href", user ? "account.html" : "signup.html");
      const label = $("[data-auth-label]", link) || link;
      if (label) label.textContent = user ? "Account" : "Sign in";
    });
  }

  /* Which social providers are switched on for this Supabase project. Cached once per page. */
  let providerSettings = null;
  async function getEnabledProviders() {
    if (providerSettings) return providerSettings;
    try {
      const res = await fetch(SUPABASE_URL + "/auth/v1/settings", { headers: { apikey: SUPABASE_KEY } });
      const data = res.ok ? await res.json() : null;
      providerSettings = (data && data.external) || {};
    } catch (error) {
      providerSettings = {};
    }
    return providerSettings;
  }
  function providerEnabled(provider) {
    return Boolean(providerSettings && providerSettings[provider] === true);
  }

  /* Reads the session supabase-js keeps in localStorage, without loading the library. */
  function storedSession() {
    try {
      const projectRef = SUPABASE_URL.replace(/^https:\/\//, "").split(".")[0];
      const raw = localStorage.getItem("sb-" + projectRef + "-auth-token");
      if (!raw) return null;
      const data = JSON.parse(raw);
      const session = data && (data.session || data);
      if (!session || !session.user) return null;
      const exp = session.expires_at ? session.expires_at * 1000 : 0;
      if (exp && exp < Date.now() - 60000) return null;
      return session;
    } catch (error) {
      return null;
    }
  }

  if (client) {
    client.auth.onAuthStateChange((_event, session) => paintNav(session && session.user ? session.user : null));
    getUser().then(paintNav);
  } else {
    const stored = storedSession();
    paintNav(stored && stored.user ? stored.user : null);
  }

  const nextPage = (() => {
    try {
      const next = new URLSearchParams(location.search).get("next") || "";
      return ["account.html", "forum.html"].includes(next) ? next : "account.html";
    } catch (error) {
      return "account.html";
    }
  })();

  window.LantasAuth = {
    client,
    $,
    $$,
    escapeHtml,
    timeAgo,
    friendlyError,
    getUser,
    signOut,
    paintNav,
    getEnabledProviders,
    providerEnabled,
    providerNames: PROVIDER_NAMES,
    nextPage,
  };
})();

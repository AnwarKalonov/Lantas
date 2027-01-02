export function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 for UTF-8 text, so GitHub file contents survive any language. */
export function b64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[c & 63] : "=";
  }
  return out;
}

export function b64Decode(text: string): string {
  const clean = String(text ?? "").replace(/[^A-Za-z0-9+/=]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]);
    const b = B64.indexOf(clean[i + 1]);
    const c = clean[i + 2] === "=" ? -1 : B64.indexOf(clean[i + 2]);
    const d = clean[i + 3] === "=" ? -1 : B64.indexOf(clean[i + 3]);
    if (a < 0 || b < 0) break;
    bytes.push((a << 2) | (b >> 4));
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
    if (c >= 0 && d >= 0) bytes.push(((c & 3) << 6) | d);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  const name = (error as { name?: string }).name;
  if (name === "AbortError") return true;
  return /abort/i.test(errorText(error));
}

export function titleFromText(text: string, hasAttachment = false): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return hasAttachment ? "Shared an image" : "New session";
  return clean.length > 42 ? `${clean.slice(0, 42)}…` : clean;
}

export function relativeTime(at: number): string {
  const diff = Math.max(0, Date.now() - at);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(at).toLocaleDateString();
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0] ?? url;
  }
}

/** Adds https:// to a bare domain. Returns null when it is not a web address. */
export function normalizeUrl(raw: string): string | null {
  const text = String(raw ?? "").trim().replace(/^[`"']+|[`"']+$/g, "");
  if (!text) return null;
  try {
    if (/^https?:\/\//i.test(text)) {
      const url = new URL(text);
      return url.hostname ? url.href : null;
    }
    if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i.test(text)) {
      return new URL(`https://${text}`).href;
    }
    if (/^localhost(?::\d+)?(?:\/\S*)?$/i.test(text)) {
      return `http://${text}`;
    }
  } catch {
    /* not a URL */
  }
  return null;
}

/** Server address with a scheme and the default port when none was typed. */
export function normalizeServerUrl(raw: string): string {
  let text = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!text) return "";
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (!url.port && url.protocol === "http:") url.port = "47820";
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return text;
  }
}

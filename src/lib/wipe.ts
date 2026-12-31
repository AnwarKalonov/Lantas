import { inTauri } from "./native";

/**
 * Removes everything Lantas keeps on this computer: browser storage (settings,
 * keys, chats, caches, voice files) and, in the desktop app, the disk folders,
 * model files, helper settings and logs. In the desktop app it restarts Lantas
 * with a clean first-launch state.
 */
export async function clearEverything(): Promise<{ native: boolean; warning?: string }> {
  // 1. Browser-side storage first, while the page is still alive.
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* storage may be blocked */
  }

  try {
    if (typeof indexedDB !== "undefined" && "databases" in indexedDB) {
      const databases = await indexedDB.databases();
      await Promise.all(
        databases.map(
          (info) =>
            new Promise<void>((resolve) => {
              if (!info.name) {
                resolve();
                return;
              }
              try {
                const request = indexedDB.deleteDatabase(info.name);
                request.onsuccess = () => resolve();
                request.onerror = () => resolve();
                request.onblocked = () => resolve();
              } catch {
                resolve();
              }
            }),
        ),
      );
    }
  } catch {
    /* IndexedDB may be unavailable */
  }

  try {
    if (typeof caches !== "undefined") {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
    }
  } catch {
    /* Cache Storage may be unavailable */
  }

  try {
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister().catch(() => false)));
    }
  } catch {
    /* no service worker support */
  }

  // 2. Desktop: remove the app's disk data, models, helpers and settings,
  //    then restart. The command schedules the restart itself.
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("wipe_app_data");
      return { native: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A partial wipe still restarts; keep the warning for the UI if the
      // process does not restart (for example a permission error).
      return { native: true, warning: message };
    }
  }

  window.location.replace("/");
  window.location.reload();
  return { native: false };
}

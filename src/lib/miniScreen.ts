/**
 * One native browser webview, several places that can show it.
 *
 * The chat dock and the floating preview popup both want the real page
 * overlaid on their own rectangle. Each claims the screen with a unique
 * owner name; the most recent claim wins and a release falls back to the
 * claim that is still mounted. Without this, closing the popup cleared the
 * rectangle and left the dock with no page.
 */

export interface MiniScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const owners = new Map<string, MiniScreenRect>();

function publish() {
  let latest: MiniScreenRect | null = null;
  for (const rect of owners.values()) latest = rect;
  window.dispatchEvent(new CustomEvent("lantas:mini-screen", { detail: latest }));
}

export function claimMiniScreen(owner: string, rect: MiniScreenRect) {
  owners.delete(owner);
  owners.set(owner, rect);
  publish();
}

export function releaseMiniScreen(owner: string) {
  if (owners.delete(owner)) publish();
}

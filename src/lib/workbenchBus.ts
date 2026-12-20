/** Opens a tab in the side Workbench from anywhere in the app. */

export const WORKBENCH_EVENT = "lantas:workbench-open";
export const COMPOSER_CONTEXT_EVENT = "lantas:composer-context";

export type WorkbenchOpenDetail =
  | { kind: "file"; path: string; line?: number }
  | { kind: "artifact"; artifactId: string; name?: string; format?: string }
  | { kind: "html"; html: string; title?: string }
  | { kind: "scad"; code: string; title?: string }
  | { kind: "context" };

export interface SelectionContext {
  text: string;
  /** The file or artifact name the text came from. */
  source: string;
  /** Optional short label, e.g. "PDF page 2" or "HTML preview". */
  label?: string;
}

/**
 * The last open request that no mounted Workbench has handled yet. The panel
 * is hidden while its event fires, so the tab is picked up when it mounts.
 */
let pending: WorkbenchOpenDetail | null = null;

function send(detail: WorkbenchOpenDetail) {
  if (typeof window === "undefined") return;
  pending = detail;
  // A mounted Workbench cancels the event. If nothing canceled it, keep the
  // detail for the next mount instead of losing the click.
  const unhandled = window.dispatchEvent(
    new CustomEvent<WorkbenchOpenDetail>(WORKBENCH_EVENT, { detail, cancelable: true }),
  );
  if (!unhandled) pending = null;
}

/** Keeps a request until the panel mounts and reads it. */
export function rememberPendingWorkbenchOpen(detail: WorkbenchOpenDetail | null | undefined) {
  if (detail) pending = detail;
}

/** Reads and clears a request that arrived while the panel was closed. */
export function takePendingWorkbenchOpen(): WorkbenchOpenDetail | null {
  const detail = pending;
  pending = null;
  return detail;
}

export function openWorkbenchFile(path: string, opts?: { line?: number }) {
  if (!path) return;
  send({ kind: "file", path, line: opts?.line });
}

export function openWorkbenchArtifact(artifactId: string, name?: string, format?: string) {
  if (!artifactId) return;
  send({ kind: "artifact", artifactId, name, format });
}

export function openWorkbenchHtml(html: string, title = "preview.html") {
  send({ kind: "html", html, title });
}

export function openWorkbenchScad(code: string, title = "model.scad") {
  send({ kind: "scad", code, title });
}

export function openWorkbenchContext() {
  send({ kind: "context" });
}

/** Sends highlighted text to the composer as context for the next request. */
export function sendSelectionToComposer(selection: SelectionContext) {
  if (typeof window === "undefined") return;
  const text = selection.text.trim();
  if (!text) return;
  window.dispatchEvent(
    new CustomEvent<SelectionContext>(COMPOSER_CONTEXT_EVENT, {
      detail: { ...selection, text },
    }),
  );
}

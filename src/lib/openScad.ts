import wasmUrl from "@loumalouomega/openscad-wasm/openscad-core.wasm?url";

/**
 * OpenSCAD in the app.
 *
 * The official OpenSCAD WebAssembly port (compiled by openscad-wasm) turns
 * `.scad` source into a real binary STL. It runs locally with no install:
 * Manifold builds the solid, then the result goes straight to the STL viewer.
 */

export class ScadCompileError extends Error {
  readonly log: string[];
  constructor(message: string, log: string[] = []) {
    super(message);
    this.name = "ScadCompileError";
    this.log = log;
  }
}

function readLog(error: unknown): string[] {
  if (!error || typeof error !== "object") return [];
  const value = error as {
    stderr?: unknown;
    diagnostics?: unknown;
    log?: unknown;
    message?: unknown;
  };
  const lines: string[] = [];
  const push = (item: unknown) => {
    if (typeof item === "string" && item.trim()) {
      lines.push(item.trim());
    } else if (Array.isArray(item)) {
      for (const child of item) {
        if (typeof child === "string" && child.trim()) lines.push(child.trim());
        else if (child && typeof child === "object") {
          const record = child as { message?: unknown; text?: unknown; line?: unknown };
          const text = String(record.message ?? record.text ?? "").trim();
          if (text) lines.push(record.line ? `Line ${record.line}: ${text}` : text);
        }
      }
    }
  };
  push(value.stderr);
  push(value.diagnostics);
  push(value.log);
  if (lines.length === 0 && typeof value.message === "string" && value.message.trim()) {
    const raw = value.message.trim();
    if (!/^abort|^RuntimeError|^scadwasm/i.test(raw)) lines.push(raw);
  }
  return Array.from(new Set(lines)).slice(0, 12);
}

/** Compile OpenSCAD source and return binary STL bytes. */
export async function compileScadToStl(code: string): Promise<Uint8Array> {
  const source = String(code ?? "").trim();
  if (!source) {
    throw new ScadCompileError("OpenSCAD source is empty. Add at least one shape, e.g. cube([20, 20, 10]).");
  }
  let renderToStl: typeof import("@loumalouomega/openscad-wasm").renderToStl;
  try {
    ({ renderToStl } = await import("@loumalouomega/openscad-wasm"));
  } catch (error) {
    throw new ScadCompileError(
      `OpenSCAD could not start: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  try {
    const bytes = await renderToStl(source, {
      backend: "manifold",
      wasmUrl,
    });
    if (!bytes || bytes.length < 15) {
      throw new ScadCompileError(
        "OpenSCAD returned an empty model. Check that the script creates a 3D solid, not only 2D shapes or an empty group.",
      );
    }
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  } catch (error) {
    if (error instanceof ScadCompileError) throw error;
    const log = readLog(error);
    const fallback = error instanceof Error ? error.message : String(error);
    const detail =
      log.length > 0
        ? log.join("\n")
        : /abort/i.test(fallback)
          ? "OpenSCAD stopped with an error. Check for an unknown module, a bad parameter or a shape with no volume."
          : fallback;
    throw new ScadCompileError(`OpenSCAD could not compile the model.\n${detail}`, log);
  }
}

/** Small STL sanity helper shared by tools and the Workbench. */
export function isBinaryStl(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 84) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  return 84 + count * 50 === bytes.length;
}

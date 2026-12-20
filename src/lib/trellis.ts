import { inTauri } from "./native";

/**
 * TRELLIS image-to-3D runs locally on a machine with an NVIDIA CUDA Python
 * environment. Lantas calls it through a small native bridge; nothing is
 * uploaded to a hosted service.
 */
export interface TrellisResult {
  ok: boolean;
  message: string;
  glbPath?: string;
  stlPath?: string;
}

export async function imageTo3d(input: {
  imagePath?: string;
  imageDataUrl?: string;
  outputDir?: string;
  name?: string;
  seed?: number;
}): Promise<TrellisResult> {
  const imagePath = (input.imagePath ?? "").trim();
  if (!imagePath) {
    return {
      ok: false,
      message:
        "TRELLIS needs an image file on disk. Pass the image path, or draw the model with OpenSCAD instead.",
    };
  }
  if (!inTauri()) {
    return {
      ok: false,
      message:
        "TRELLIS image-to-3D runs in the desktop app with a local CUDA install. In the browser, use model3d openscad instead.",
    };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<string>("trellis_image_to_3d", {
      imagePath,
      outputDir: input.outputDir ?? null,
      name: input.name ?? null,
      seed: input.seed ?? null,
    });
    const parsed = parseResult(raw);
    if (!parsed) {
      return { ok: false, message: "TRELLIS finished but did not report an output file." };
    }
    return {
      ok: true,
      message: "TRELLIS built the 3D model.",
      glbPath: parsed.glbPath,
      stlPath: parsed.stlPath,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message };
  }
}

function parseResult(raw: string): { glbPath?: string; stlPath?: string } | null {
  if (!raw) return null;
  const lines = raw.split("\n").map((line) => line.trim()).filter(Boolean).reverse();
  for (const line of lines) {
    if (!line.startsWith("{")) continue;
    try {
      const value = JSON.parse(line) as Record<string, unknown>;
      const glbPath = typeof value.glb_path === "string" ? value.glb_path : typeof value.glbPath === "string" ? value.glbPath : undefined;
      const stlPath = typeof value.stl_path === "string" ? value.stl_path : typeof value.stlPath === "string" ? value.stlPath : undefined;
      if (glbPath || stlPath) return { glbPath, stlPath };
    } catch {
      /* keep looking for the JSON line */
    }
  }
  return null;
}

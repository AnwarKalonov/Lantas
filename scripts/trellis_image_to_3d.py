#!/usr/bin/env python3
"""Build one 3D model from one image with a local Microsoft TRELLIS install.

Run inside the TRELLIS Python environment. Lantas calls this script through
the native bridge; it needs an NVIDIA GPU with CUDA and the TRELLIS setup from
https://github.com/microsoft/TRELLIS.

Usage:
  python trellis_image_to_3d.py --image photo.png --output model.glb \
      [--stl model.stl] [--seed 42]

Prints one JSON line on success: {"ok": true, "glb_path": ..., "stl_path": ...}
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def main() -> int:
    parser = argparse.ArgumentParser(description="TRELLIS image to 3D")
    parser.add_argument("--image", required=True, help="Input image path")
    parser.add_argument("--output", required=True, help="Output GLB path")
    parser.add_argument("--stl", default="", help="Optional STL path for the mesh")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    image_path = os.path.abspath(os.path.expanduser(args.image))
    glb_path = os.path.abspath(os.path.expanduser(args.output))
    stl_path = os.path.abspath(os.path.expanduser(args.stl)) if args.stl else os.path.splitext(glb_path)[0] + ".stl"

    if not os.path.isfile(image_path):
        print(f"Image not found: {image_path}", file=sys.stderr)
        return 2

    os.environ.setdefault("SPCONV_ALGO", "native")
    os.makedirs(os.path.dirname(glb_path) or ".", exist_ok=True)
    os.makedirs(os.path.dirname(stl_path) or ".", exist_ok=True)

    try:
        import torch
        from PIL import Image
        from trellis.pipelines import TrellisImageTo3DPipeline
        from trellis.utils import postprocessing_utils
    except Exception as exc:  # noqa: BLE001
        print(
            "TRELLIS is not importable in this Python. Install it from "
            "https://github.com/microsoft/TRELLIS (CUDA PyTorch, requirements, "
            f"and the CUDA extensions). Details: {exc}",
            file=sys.stderr,
        )
        return 3

    if not torch.cuda.is_available():
        print(
            "TRELLIS needs an NVIDIA GPU with CUDA. torch.cuda.is_available() is false "
            "in this Python environment.",
            file=sys.stderr,
        )
        return 4

    model_name = os.environ.get("LANTAS_TRELLIS_MODEL", "microsoft/TRELLIS-image-large")
    print(f"Loading {model_name}...", file=sys.stderr)
    pipeline = TrellisImageTo3DPipeline.from_pretrained(model_name)
    pipeline.cuda()

    image = Image.open(image_path).convert("RGBA")
    print(f"Building 3D from {os.path.basename(image_path)} (seed {args.seed})...", file=sys.stderr)
    outputs = pipeline.run(image, seed=args.seed)

    glb = postprocessing_utils.to_glb(
        outputs["gaussian"][0],
        outputs["mesh"][0],
        simplify=0.95,
        texture_size=1024,
    )
    glb.export(glb_path)
    if not os.path.isfile(glb_path) or os.path.getsize(glb_path) == 0:
        print("TRELLIS did not write a GLB file.", file=sys.stderr)
        return 5

    final_stl = ""
    try:
        import trimesh

        mesh = trimesh.load(glb_path, force="mesh")
        if mesh is None or getattr(mesh, "is_empty", False):
            raise ValueError("The GLB has no mesh geometry.")
        mesh.export(stl_path)
        if os.path.isfile(stl_path) and os.path.getsize(stl_path) > 0:
            final_stl = stl_path
        else:
            print("STL export produced no file.", file=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        print(f"GLB was saved, but STL conversion failed: {exc}", file=sys.stderr)
        final_stl = ""

    torch.cuda.empty_cache()
    print(
        json.dumps(
            {
                "ok": True,
                "glb_path": glb_path,
                "stl_path": final_stl,
            }
        ),
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

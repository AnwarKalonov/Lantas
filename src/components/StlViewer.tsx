import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import type { StlMesh } from "../lib/stl";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

interface Vec {
  x: number;
  y: number;
  z: number;
}

interface Face {
  z: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
  shade: number;
}

function rot(x: number, y: number, z: number, cy: number, sy: number, cp: number, sp: number): Vec {
  const rx = x * cy + z * sy;
  const rz = -x * sy + z * cy;
  return { x: rx, y: y * cp - rz * sp, z: y * sp + rz * cp };
}

function proj(p: Vec, centerX: number, centerY: number, radius: number, cam: number, zoom: number) {
  const persp = (cam / Math.max(0.35, cam - p.z)) * zoom;
  return { x: centerX + p.x * radius * persp, y: centerY - p.y * radius * persp };
}

/** A softly shaded 3D view drawn in canvas 2D. No WebGL context to lose. */
export function StlViewer({
  mesh,
  className,
  compact,
}: {
  mesh: StlMesh;
  className?: string;
  compact?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [resetTick, setResetTick] = useState(0);
  const view = useRef({ yaw: -0.62, pitch: 0.42, zoom: 1, dragging: false, lx: 0, ly: 0 });
  const still = useMemo(
    () =>
      typeof window !== "undefined" &&
      (document.documentElement.classList.contains("reduce-motion") ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
    [],
  );

  // The 2D painter stays smooth when each frame holds about this many faces.
  const frame = useMemo(() => {
    const total = mesh.drawnTriangles;
    const limit = compact ? 8000 : 24000;
    const stride = Math.max(1, Math.ceil(total / limit));
    const count = Math.ceil(total / stride);
    const indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i * stride;
    return { indices, stride, count };
  }, [mesh, compact]);

  useEffect(() => {
    view.current.yaw = -0.62;
    view.current.pitch = 0.42;
    view.current.zoom = 1;
  }, [mesh, resetTick]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(120, rect.width);
      height = Math.max(120, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    const { positions, bounds } = mesh;
    const [cx0, cy0, cz0] = bounds.center;
    const span = Math.max(bounds.size[0], bounds.size[1], bounds.size[2], 1e-6);
    const scaleNorm = 1 / span;
    const base = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      base[i] = (positions[i] - cx0) * scaleNorm;
      base[i + 1] = (positions[i + 1] - cy0) * scaleNorm;
      base[i + 2] = (positions[i + 2] - cz0) * scaleNorm;
    }

    const faces: Face[] = [];
    const light = { x: 0.32, y: 0.68, z: 0.66 };
    const list = frame.indices;

    const render = () => {
      if (!width || !height) return;
      const v = view.current;
      const cy = Math.cos(v.yaw);
      const sy = Math.sin(v.yaw);
      const cp = Math.cos(v.pitch);
      const sp = Math.sin(v.pitch);
      const radius = Math.min(width, height) * (compact ? 0.4 : 0.43);
      const cam = 3.4;
      const centerX = width / 2;
      const centerY = height / 2 + (compact ? 0 : 4);
      const zoom = v.zoom;
      ctx.clearRect(0, 0, width, height);

      const g = ctx.createRadialGradient(centerX, height * 0.84, 4, centerX, height * 0.84, radius * 1.15);
      g.addColorStop(0, "rgba(96, 132, 190, 0.16)");
      g.addColorStop(1, "rgba(96, 132, 190, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(centerX, height * 0.84, radius * 1.1, radius * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();

      if (mesh.drawnTriangles === 0) return;
      faces.length = 0;
      for (let k = 0; k < list.length; k++) {
        const tri = list[k];
        const o = tri * 9;
        const ra = rot(base[o], base[o + 1], base[o + 2], cy, sy, cp, sp);
        const rb = rot(base[o + 3], base[o + 4], base[o + 5], cy, sy, cp, sp);
        const rc = rot(base[o + 6], base[o + 7], base[o + 8], cy, sy, cp, sp);
        const ux = rb.x - ra.x;
        const uy = rb.y - ra.y;
        const uz = rb.z - ra.z;
        const vx = rc.x - ra.x;
        const vy = rc.y - ra.y;
        const vz = rc.z - ra.z;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) continue;
        nx /= len;
        ny /= len;
        nz /= len;
        // Back faces (normal pointing away from the camera) are hidden.
        if (nz < -0.02) continue;
        const lambert = Math.abs(nx * light.x + ny * light.y + nz * light.z);
        const shade = Math.min(1, 0.24 + lambert * 0.8);
        const pa = proj(ra, centerX, centerY, radius, cam, zoom);
        const pb = proj(rb, centerX, centerY, radius, cam, zoom);
        const pc = proj(rc, centerX, centerY, radius, cam, zoom);
        faces.push({
          z: (ra.z + rb.z + rc.z) / 3,
          ax: pa.x,
          ay: pa.y,
          bx: pb.x,
          by: pb.y,
          cx: pc.x,
          cy: pc.y,
          shade,
        });
      }
      faces.sort((a, b) => a.z - b.z);
      const outline = !compact && frame.stride <= 2;
      for (let i = 0; i < faces.length; i++) {
        const f = faces[i];
        const s = f.shade;
        ctx.fillStyle = `rgb(${Math.round(58 + s * 150)},${Math.round(72 + s * 142)},${Math.round(94 + s * 122)})`;
        ctx.beginPath();
        ctx.moveTo(f.ax, f.ay);
        ctx.lineTo(f.bx, f.by);
        ctx.lineTo(f.cx, f.cy);
        ctx.closePath();
        ctx.fill();
        if (outline) {
          ctx.strokeStyle = `rgba(12, 18, 30, ${0.08 + s * 0.08})`;
          ctx.lineWidth = 0.4;
          ctx.stroke();
        }
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (autoRotate && !still && !view.current.dragging) {
        view.current.yaw += dt * 0.42;
      }
      render();
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [mesh, frame, autoRotate, still, compact, resetTick]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const v = view.current;
    v.dragging = true;
    v.lx = event.clientX;
    v.ly = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const v = view.current;
    if (!v.dragging) return;
    const dx = event.clientX - v.lx;
    const dy = event.clientY - v.ly;
    v.lx = event.clientX;
    v.ly = event.clientY;
    v.yaw += dx * 0.009;
    v.pitch = Math.max(-1.45, Math.min(1.45, v.pitch + dy * 0.009));
  };
  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    view.current.dragging = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* pointer may already be released */
    }
  };
  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const v = view.current;
    v.zoom = Math.max(0.35, Math.min(4.5, v.zoom * (event.deltaY > 0 ? 0.92 : 1.08)));
  };

  return (
    <div className={cx("wb-stl", compact && "is-compact", className)} ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="wb-stl-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onWheel={onWheel}
        aria-label="3D model preview. Drag to rotate, scroll to zoom."
      />
      <div className="wb-stl-tools">
        <button
          type="button"
          className={cx("wb-mini-btn", autoRotate && !still && "is-on")}
          onClick={() => setAutoRotate((on) => !on)}
          title={autoRotate ? "Stop rotation" : "Auto-rotate"}
        >
          <Icon name={autoRotate ? "pause" : "play"} size={11} />
          {autoRotate ? "Spinning" : "Spin"}
        </button>
        <button type="button" className="wb-mini-btn" onClick={() => setResetTick((n) => n + 1)} title="Reset view">
          <Icon name="refresh" size={11} />
          Reset
        </button>
      </div>
      <div className="wb-stl-hint">Drag to rotate · scroll to zoom</div>
    </div>
  );
}

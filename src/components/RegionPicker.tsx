import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Full-screen interactive rectangle picker. The native side opens this window
 * for Wake-on-Change regions and Dry-Run ghost targets. The user drags a box
 * (or moves/resizes the pre-drawn one) and confirms. The chosen rectangle is
 * sent back to the main window as fractions of the display.
 */

interface InitState {
  initial?: number[];
  label?: string;
  /** "region" draws a box; "lasso" lets the user circle a target freely. */
  mode?: string;
}

interface FracBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_SIZE = 0.006;

function readInit(): InitState {
  const raw = (window as unknown as { __lantasPickerInit?: InitState }).__lantasPickerInit;
  return raw && typeof raw === "object" ? raw : {};
}

export function RegionPicker() {
  const init = useRef<InitState>(readInit());
  const lassoMode = init.current.mode === "lasso";
  const [points, setPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [circling, setCircling] = useState(false);
  const pointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const [box, setBox] = useState<FracBox | null>(() => {
    const values = init.current.initial;
    if (Array.isArray(values) && values.length === 4 && values.every((value) => Number.isFinite(value))) {
      return {
        x: Math.max(0, Math.min(1, values[0])),
        y: Math.max(0, Math.min(1, values[1])),
        w: Math.max(MIN_SIZE, Math.min(1 - values[0], values[2])),
        h: Math.max(MIN_SIZE, Math.min(1 - values[1], values[3])),
      };
    }
    return null;
  });
  const [drag, setDrag] = useState<null | {
    mode: "draw" | "move" | "size";
    startX: number;
    startY: number;
    origin: FracBox | null;
  }>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const label = (init.current.label ?? "").trim();
  const title = label || "Draw a box around the screen region";

  const closeSelf = useCallback(async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("region_picker_close");
    } catch {
      /* browser preview */
    }
  }, []);

  const finish = useCallback(
    async (value: FracBox | null) => {
      try {
        const { emitTo } = await import("@tauri-apps/api/event");
        if (!value) {
          await emitTo("main", "lantas:region-picked", { cancel: true });
        } else {
          await emitTo("main", "lantas:region-picked", {
            region: [value.x, value.y, value.w, value.h],
          });
        }
      } catch {
        /* browser preview */
      }
      await closeSelf();
    },
    [closeSelf],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void finish(null);
      }
      if (event.key === "Enter" && box && !lassoMode) {
        event.preventDefault();
        void finish(box);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [box, finish, lassoMode]);

  const localPoint = (event: React.PointerEvent): { fx: number; fy: number } => {
    const rect = layerRef.current?.getBoundingClientRect();
    const width = rect?.width || window.innerWidth || 1;
    const height = rect?.height || window.innerHeight || 1;
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    return {
      fx: Math.max(0, Math.min(1, (event.clientX - left) / width)),
      fy: Math.max(0, Math.min(1, (event.clientY - top) / height)),
    };
  };

  const finishLasso = useCallback(async () => {
    const drawn = pointsRef.current;
    setCircling(false);
    if (drawn.length < 4) {
      pointsRef.current = [];
      setPoints([]);
      return;
    }
    const xs = drawn.map((point) => point.x);
    const ys = drawn.map((point) => point.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    const region = [
      Math.max(0, minX),
      Math.max(0, minY),
      Math.max(0.004, maxX - minX),
      Math.max(0.004, maxY - minY),
    ];
    try {
      const { emitTo } = await import("@tauri-apps/api/event");
      await emitTo("main", "lantas:region-picked", {
        lasso: { points: drawn.map((point) => [point.x, point.y]), region },
      });
    } catch {
      /* browser preview */
    }
    await closeSelf();
  }, [closeSelf]);

  const lassoDown = (event: React.PointerEvent) => {
    if ((event.target as HTMLElement).closest("[data-picker-ui]")) return;
    const raw = localPoint(event);
    const point = { x: raw.fx, y: raw.fy };
    layerRef.current?.setPointerCapture(event.pointerId);
    event.preventDefault();
    pointsRef.current = [point];
    setPoints([point]);
    setCircling(true);
  };

  const lassoMove = (event: React.PointerEvent) => {
    if (!circling) return;
    const raw = localPoint(event);
    const next = { x: raw.fx, y: raw.fy };
    const last = pointsRef.current[pointsRef.current.length - 1];
    if (last && Math.hypot(next.x - last.x, next.y - last.y) < 0.003) return;
    pointsRef.current = [...pointsRef.current, next];
    setPoints(pointsRef.current);
  };

  const lassoUp = (event: React.PointerEvent) => {
    if (!circling) return;
    try {
      layerRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      /* pointer capture can already be released */
    }
    void finishLasso();
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (lassoMode) return;
    if ((event.target as HTMLElement).closest("[data-picker-ui]")) return;
    const { fx, fy } = localPoint(event);
    let mode: "draw" | "move" | "size" = "draw";
    let origin: FracBox | null = null;
    if (box) {
      const inside = fx >= box.x && fx <= box.x + box.w && fy >= box.y && fy <= box.y + box.h;
      const corner = fx >= box.x + box.w - 0.035 && fy >= box.y + box.h - 0.035 && inside;
      if (corner) {
        mode = "size";
        origin = { ...box };
      } else if (inside) {
        mode = "move";
        origin = { ...box };
      }
    }
    layerRef.current?.setPointerCapture(event.pointerId);
    event.preventDefault();
    setDrag({ mode, startX: fx, startY: fy, origin });
    if (mode === "draw") setBox({ x: fx, y: fy, w: 0, h: 0 });
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag) return;
    const { fx, fy } = localPoint(event);
    if (drag.mode === "draw") {
      setBox({
        x: Math.min(drag.startX, fx),
        y: Math.min(drag.startY, fy),
        w: Math.abs(fx - drag.startX),
        h: Math.abs(fy - drag.startY),
      });
    } else if (drag.mode === "move" && drag.origin) {
      const origin = drag.origin;
      setBox({
        ...origin,
        x: Math.max(0, Math.min(1 - origin.w, origin.x + (fx - drag.startX))),
        y: Math.max(0, Math.min(1 - origin.h, origin.y + (fy - drag.startY))),
      });
    } else if (drag.mode === "size" && drag.origin) {
      const origin = drag.origin;
      setBox({
        ...origin,
        w: Math.max(MIN_SIZE, Math.min(1 - origin.x, fx - origin.x)),
        h: Math.max(MIN_SIZE, Math.min(1 - origin.y, fy - origin.y)),
      });
    }
  };

  const onPointerUp = (event: React.PointerEvent) => {
    if (!drag) return;
    layerRef.current?.releasePointerCapture(event.pointerId);
    setDrag(null);
    setBox((current) => {
      if (!current || current.w < MIN_SIZE || current.h < MIN_SIZE) return drag.origin ?? null;
      return current;
    });
  };

  const ready = Boolean(box && box.w >= MIN_SIZE && box.h >= MIN_SIZE);
  const pixelWidth = box ? Math.round(box.w * (window.innerWidth || 1)) : 0;
  const pixelHeight = box ? Math.round(box.h * (window.innerHeight || 1)) : 0;
  const viewW = window.innerWidth || 1;
  const viewH = window.innerHeight || 1;

  if (lassoMode) {
    return (
      <div
        ref={layerRef}
        className="lasso-picker"
        onPointerDown={lassoDown}
        onPointerMove={lassoMove}
        onPointerUp={lassoUp}
        onPointerCancel={lassoUp}
      >
        <svg className="lasso-picker-svg" width={viewW} height={viewH} aria-hidden="true">
          <defs>
            <linearGradient id="lasso-ink" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7df5cf" />
              <stop offset="55%" stopColor="#8fc7ff" />
              <stop offset="100%" stopColor="#c9a8ff" />
            </linearGradient>
          </defs>
          {points.length > 1 && (
            <polyline
              className="lasso-picker-line"
              points={points.map((point) => `${point.x * viewW},${point.y * viewH}`).join(" ")}
              fill="none"
              stroke="url(#lasso-ink)"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
        {!points.length && (
          <div className="lasso-picker-hint" data-picker-ui>
            <span className="lasso-picker-beat" aria-hidden="true" />
            <span>{title || "Draw a loop around what you mean"}</span>
            <small>Hold the mouse button and circle the target. Release to select. Esc cancels.</small>
          </div>
        )}
        <div className="lasso-picker-bar" data-picker-ui onPointerDown={(event) => event.stopPropagation()}>
          <span className="lasso-picker-brand">Lantas loop</span>
          <span className="lasso-picker-tip">Release when the loop is closed</span>
          <button type="button" onClick={() => void finish(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={layerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      style={{
        position: "fixed",
        inset: 0,
        cursor: drag?.mode === "move" ? "grabbing" : "crosshair",
        background: "rgba(4, 9, 14, 0.28)",
        userSelect: "none",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        overflow: "hidden",
      }}
    >
      {box && ready && (
        <div
          style={{
            position: "absolute",
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
            border: "2px dashed #7df5cf",
            background: "rgba(125, 245, 207, 0.08)",
            borderRadius: 6,
            boxShadow: "0 0 0 9999px rgba(4, 9, 14, 0.34), 0 0 0 1px rgba(0,0,0,0.5)",
            boxSizing: "border-box",
          }}
        >
          <span
            style={{
              position: "absolute",
              left: 0,
              top: -26,
              padding: "3px 8px",
              borderRadius: 6,
              background: "#071614",
              color: "#d9fff6",
              fontSize: 12,
              fontWeight: 600,
              whiteSpace: "nowrap",
              border: "1px solid rgba(125,245,207,0.35)",
            }}
          >
            {label || "Selected region"} · {pixelWidth} × {pixelHeight}
          </span>
          <span
            style={{
              position: "absolute",
              right: -7,
              bottom: -7,
              width: 14,
              height: 14,
              borderRadius: 4,
              background: "#7df5cf",
              border: "2px solid #05201b",
              cursor: "nwse-resize",
            }}
          />
        </div>
      )}

      {!box && (
        <div
          data-picker-ui
          style={{
            position: "fixed",
            left: "50%",
            top: "42%",
            transform: "translate(-50%, -50%)",
            padding: "14px 18px",
            borderRadius: 12,
            background: "rgba(8, 15, 20, 0.92)",
            color: "#e6fffb",
            fontSize: 14,
            fontWeight: 600,
            border: "1px solid rgba(125,245,207,0.25)",
            pointerEvents: "none",
          }}
        >
          Click and drag to draw the region
        </div>
      )}

      <div
        data-picker-ui
        onPointerDown={(event) => event.stopPropagation()}
        style={{
          position: "fixed",
          left: "50%",
          bottom: 34,
          transform: "translateX(-50%)",
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "10px 14px",
          borderRadius: 14,
          background: "rgba(8, 15, 20, 0.94)",
          color: "#e6fffb",
          fontSize: 12.5,
          boxShadow: "0 16px 50px rgba(0,0,0,0.45)",
          border: "1px solid rgba(125,245,207,0.2)",
          cursor: "default",
        }}
      >
        <span style={{ maxWidth: 360 }}>
          {title}
          <span style={{ display: "block", opacity: 0.65, fontSize: 11, marginTop: 2 }}>
            Drag inside to move, drag the corner to resize. Enter confirms, Esc cancels.
          </span>
        </span>
        <button
          type="button"
          onClick={() => void finish(null)}
          style={{
            padding: "7px 12px",
            border: 0,
            borderRadius: 8,
            background: "#334155",
            color: "#f8fafc",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={() => box && void finish(box)}
          style={{
            padding: "7px 14px",
            border: 0,
            borderRadius: 8,
            background: ready ? "#7df5cf" : "#36504a",
            color: ready ? "#05201b" : "#9ab8b1",
            fontWeight: 700,
            cursor: ready ? "pointer" : "default",
          }}
        >
          Confirm
        </button>
      </div>
    </div>
  );
}

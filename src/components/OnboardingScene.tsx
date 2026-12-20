import { useRef, type PointerEvent } from "react";
import { cx } from "../lib/util";
import { Mascot } from "./Mascot";

/**
 * The moving 3D welcome scene. Everything here is CSS 3D transforms and one
 * SVG mascot, so it costs no bundle weight and runs inside a WKWebView without
 * a GPU context. The pointer tilts the rig a little; reduced motion stops it.
 */
export function OnboardingScene({ still = false }: { still?: boolean }) {
  const sceneRef = useRef<HTMLDivElement>(null);

  const tilt = (event: PointerEvent<HTMLDivElement>) => {
    if (still) return;
    const node = sceneRef.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const px = Math.max(-1, Math.min(1, ((event.clientX - box.left) / box.width) * 2 - 1));
    const py = Math.max(-1, Math.min(1, ((event.clientY - box.top) / box.height) * 2 - 1));
    node.style.setProperty("--px", px.toFixed(3));
    node.style.setProperty("--py", py.toFixed(3));
  };

  const resetTilt = () => {
    const node = sceneRef.current;
    if (!node) return;
    node.style.setProperty("--px", "0");
    node.style.setProperty("--py", "0");
  };

  return (
    <div
      ref={sceneRef}
      className={cx("ob-scene", still && "is-still")}
      aria-hidden="true"
      onPointerMove={tilt}
      onPointerLeave={resetTilt}
    >
      <span className="ob-aura ob-aura-a" />
      <span className="ob-aura ob-aura-b" />
      <span className="ob-aura ob-aura-c" />

      <div className="ob-floor">
        <div className="ob-floor-grid" />
      </div>

      <div className="ob-rig">
        <span className="ob-ring ob-ring-1" />
        <span className="ob-ring ob-ring-2" />
        <span className="ob-ring ob-ring-3" />

        <div className="ob-core">
          <span className="ob-core-glow" />
          <span className="ob-core-shell" />
          <span className="ob-core-mascot">
            <Mascot size={78} expression="wink" follow={false} interactive={false} ambient={false} />
          </span>
        </div>

        <div className="ob-cube ob-cube-a">
          <span className="ob-face ob-face-front" />
          <span className="ob-face ob-face-back" />
          <span className="ob-face ob-face-right" />
          <span className="ob-face ob-face-left" />
          <span className="ob-face ob-face-top" />
          <span className="ob-face ob-face-bottom" />
        </div>

        <div className="ob-cube ob-cube-b">
          <span className="ob-face ob-face-front" />
          <span className="ob-face ob-face-back" />
          <span className="ob-face ob-face-right" />
          <span className="ob-face ob-face-left" />
          <span className="ob-face ob-face-top" />
          <span className="ob-face ob-face-bottom" />
        </div>

        <span className="ob-gem ob-gem-a" />
        <span className="ob-gem ob-gem-b" />

        <span className="ob-orb ob-orb-a" />
        <span className="ob-orb ob-orb-b" />

        <span className="ob-pill ob-pill-a" />
        <span className="ob-pill ob-pill-b" />
        <span className="ob-pill ob-pill-c" />

        <span className="ob-shard ob-shard-a" />
        <span className="ob-shard ob-shard-b" />
        <span className="ob-shard ob-shard-c" />
      </div>

      <span className="ob-scene-vignette" />
    </div>
  );
}

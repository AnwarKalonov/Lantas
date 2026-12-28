import { useEffect, useId, useMemo, useRef, type CSSProperties } from "react";
import {
  byName,
  eyePath,
  mergedPath,
  mouthPath,
  resolveAvatar,
  type MascotExpression,
  type Pose,
} from "../lib/mascot";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { isAppIdle, subscribeAppWake } from "../lib/windowActivity";

interface MascotProps {
  /** The state to hold. One-shot moods (think, success, poke…) settle to idle. */
  expression?: MascotExpression;
  /** Overrides the avatar chosen in Settings, for previews and pickers. */
  avatar?: string;
  size?: number;
  /** Eyes and body follow the pointer. */
  follow?: boolean;
  /** Poke it four times and it snaps; rub it and it melts. */
  interactive?: boolean;
  /** Drifts to bored, then asleep, when nothing happens for a while. */
  ambient?: boolean;
  className?: string;
  label?: string;
}

/**
 * The Lantas mascot.
 *
 * The pose is drawn straight into the SVG every frame, outside React, so a
 * streaming reply can re-render the transcript around it without restarting the
 * animation. It follows the pointer, blinks, and reacts to being poked or pet.
 */
export function Mascot({
  expression = "idle",
  avatar,
  size = 32,
  follow = true,
  interactive = true,
  ambient = true,
  className,
  label,
}: MascotProps) {
  const { state } = useStore();
  const avatarId = avatar ?? state.settings.avatar ?? "cloud";
  // A custom spec is rebuilt only when the saved mascots change, so a parent
  // re-render never restarts the animation.
  const av = useMemo(
    () => resolveAvatar(avatarId, state.settings.customAvatars),
    [avatarId, state.settings.customAvatars],
  );
  const still = state.settings.reduceMotion;
  const colors = state.settings.avatarColors?.[avatarId] ?? av.colors;
  const palette = colors
    ? ({
        "--mascot-body": colors.body,
        "--mascot-ink": colors.ink,
        "--mascot-shadow": colors.shadow,
      } as CSSProperties)
    : undefined;
  const clipId = `mascot-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<SVGGElement>(null);
  const turnRef = useRef<SVGGElement>(null);
  const featuresRef = useRef<SVGGElement>(null);
  const bodyRef = useRef<SVGPathElement>(null);
  const shadowRef = useRef<SVGPathElement>(null);
  const eyeLRef = useRef<SVGGElement>(null);
  const eyeRRef = useRef<SVGGElement>(null);
  const mergedRef = useRef<SVGPathElement>(null);
  const mouthRef = useRef<SVGPathElement>(null);

  // A prop change becomes a pending play request. The frame loop applies it
  // once, so a one-shot mood that settles to idle never restarts itself.
  const pendingRef = useRef<MascotExpression | null>(expression);
  useEffect(() => {
    pendingRef.current = expression;
  }, [expression]);

  useEffect(() => {
    const svg = svgRef.current;
    const stage = stageRef.current;
    const turn = turnRef.current;
    const features = featuresRef.current;
    const body = bodyRef.current;
    const shadow = shadowRef.current;
    const eyeL = eyeLRef.current;
    const eyeR = eyeRRef.current;
    const merged = mergedRef.current;
    const mouth = mouthRef.current;
    if (!svg || !stage || !turn || !features || !body || !shadow || !eyeL || !eyeR || !merged || !mouth) {
      return;
    }

    const started = performance.now();
    let current = byName[expression] ?? byName.idle;
    let startedAt = started;
    let lastInteraction = started;
    let blinkAt = started + 2200;
    let blinkUntil = 0;
    let raf = 0;
    let lastFrame = 0;
    let pokes: number[] = [];
    const rub = { lastX: null as number | null, dir: 0, flips: 0, last: 0 };
    const cur = { ex: 0, ey: 0, exR: 0, eyR: 0, hx: 0, hy: 0, rot: 0, sx: 1, sy: 1 };
    const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
    const paths: Record<string, string> = {};
    // Several mascots can share the page, so the rect is cached and refreshed a
    // few times a second instead of forcing a layout read on every mousemove.
    let rect = svg.getBoundingClientRect();
    let rectAt = performance.now();
    const measure = (now: number) => {
      if (now - rectAt < 500) return;
      rect = svg.getBoundingClientRect();
      rectAt = now;
    };

    const play = (name: MascotExpression) => {
      const next = byName[name] ?? byName.idle;
      current = next;
      startedAt = performance.now();
      svg.setAttribute("aria-label", `${label ?? `Lantas ${av.name} mascot`} — ${next.label}`);
    };

    const setPath = (element: Element, key: string, d: string) => {
      if (paths[key] === d) return;
      paths[key] = d;
      element.setAttribute("d", d);
    };

    /* ----------------------------------------------------- pointer follow */

    const onGaze = (event: PointerEvent) => {
      if (still || !follow) return;
      measure(performance.now());
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      gaze.tx = Math.max(-1, Math.min(1, (event.clientX - cx) / Math.max(rect.width * 1.1, 260)));
      gaze.ty = Math.max(-1, Math.min(1, (event.clientY - cy) / Math.max(rect.height * 1.1, 260)));
      lastInteraction = performance.now();
    };

    /* -------------------------------------------------- poke and pet */

    const onPoke = (event: PointerEvent) => {
      if (!interactive) return;
      event.preventDefault();
      const now = performance.now();
      lastInteraction = now;
      if (current.name === "sleep" || current.name === "bored") play("wake");
      pokes = pokes.filter((at) => now - at < 2200);
      pokes.push(now);
      if (pokes.length >= 4) {
        pokes = [];
        play("angry");
      } else {
        play("poke");
      }
    };

    const onPet = (event: PointerEvent) => {
      if (!interactive) return;
      const now = performance.now();
      measure(now);
      const inside =
        event.clientX > rect.left &&
        event.clientX < rect.right &&
        event.clientY > rect.top &&
        event.clientY < rect.bottom;
      if (!inside) {
        rub.lastX = null;
        rub.flips = 0;
        return;
      }
      lastInteraction = now;
      if (rub.lastX === null) {
        rub.lastX = event.clientX;
        return;
      }
      const dx = event.clientX - rub.lastX;
      if (Math.abs(dx) < 3) return;
      rub.lastX = event.clientX;
      const dir = Math.sign(dx);
      if (dir !== rub.dir) {
        if (now - rub.last < 520) rub.flips += 1;
        rub.last = now;
        rub.dir = dir;
      }
      if (now - rub.last > 700) rub.flips = 0;
      if (rub.flips >= 4 && current.name !== "pet") {
        rub.flips = 0;
        play("pet");
      }
    };

    const onWake = () => {
      if (!interactive) return;
      lastInteraction = performance.now();
      if (current.name === "sleep" || current.name === "bored") play("wake");
    };

    svg.addEventListener("pointerdown", onPoke);
    window.addEventListener("pointermove", onGaze, { passive: true });
    window.addEventListener("pointermove", onPet, { passive: true });
    svg.addEventListener("pointerenter", onWake);

    /* ------------------------------------------------------------- render */

    const render = (now: number) => {
      raf = 0;
      // Do not draw while Lantas is hidden or in the background.
      if (isAppIdle()) return;
      // Cap cosmetic drawing at ~30 fps instead of every display frame.
      const dt = lastFrame ? Math.min(64, Math.max(8, now - lastFrame)) : 16.667;
      if (lastFrame && dt < 30) {
        raf = requestAnimationFrame(render);
        return;
      }
      lastFrame = now;
      const step = dt / 16.667;
      measure(now);
      if (pendingRef.current) {
        const next = pendingRef.current;
        pendingRef.current = null;
        if (next !== current.name) play(next);
      }

      if (!current.loop && current.dur && now - startedAt > current.dur + 320) play("idle");

      if (ambient && !still) {
        const quiet = now - lastInteraction;
        if (quiet > 180_000 && current.name !== "sleep") play("sleep");
        else if (quiet > 45_000 && current.name === "idle") play("bored");
      }

      const elapsed = still ? 0 : now - startedAt;
      const pose: Pose = current.frame(elapsed) ?? {};

      const fx = !still && follow ? gaze.x * 2.6 : 0;
      const fy = !still && follow ? gaze.y * 2 : 0;
      const baseEx = pose.ex ?? 0;
      const baseEy = pose.ey ?? 0;
      const target = {
        ex: baseEx + fx,
        ey: baseEy + fy,
        exR: (pose.exR ?? baseEx) + fx,
        eyR: (pose.eyR ?? baseEy) + fy,
        hx: (pose.hx ?? 0) + (!still && follow ? gaze.x * 6 : 0),
        hy: (pose.hy ?? 0) + (!still && follow ? gaze.y * 4 : 0),
        rot: (pose.rot ?? 0) + (!still && follow ? gaze.x * 1.8 : 0),
        sx: pose.sx ?? 1,
        sy: pose.sy ?? 1,
      };

      // Scale the easing by the real frame time so 30 fps matches the old
      // 60 fps feel instead of settling twice as slowly.
      for (const key of Object.keys(cur) as Array<keyof typeof cur>) {
        const rate = key === "sx" || key === "sy" ? 0.3 : 0.22;
        const eased = 1 - Math.pow(1 - rate, step);
        cur[key] += (target[key] - cur[key]) * eased;
      }
      if (!still) {
        const followRate = 1 - Math.pow(1 - 0.14, step);
        gaze.x += (gaze.tx - gaze.x) * followRate;
        gaze.y += (gaze.ty - gaze.y) * followRate;
        if (now > blinkAt) {
          blinkUntil = now + 130;
          blinkAt = now + 2600 + Math.random() * 3000;
        }
      }
      const blinking = !still && now < blinkUntil;

      // Fake 3D: the body narrows and darkens as it turns, and shows its back
      // instead of the face past the halfway point.
      const spin = pose.spin || 0;
      const cos = Math.cos(spin);
      const back = cos < 0;
      const width = Math.max(0.055, Math.abs(cos));
      const [pivotX, pivotY] = av.pivot;
      const hx = Math.round(cur.hx);
      const hy = Math.round(cur.hy);

      stage.setAttribute(
        "transform",
        `translate(${hx} ${hy}) translate(${pivotX} ${pivotY}) rotate(${cur.rot.toFixed(
          2,
        )}) scale(${(width * cur.sx).toFixed(3)} ${cur.sy.toFixed(3)}) translate(${-pivotX} ${-pivotY})`,
      );

      body.style.filter = `brightness(${(0.72 + 0.28 * width).toFixed(3)})`;
      shadow.setAttribute("opacity", (0.85 * (0.25 + 0.75 * width)).toFixed(3));
      shadow.setAttribute(
        "transform",
        `translate(${back ? -av.shadow[0] : av.shadow[0]} ${av.shadow[1]})`,
      );

      const mergeShape = pose.merge || null;
      const eyeLName = pose.eyeL ?? "open";
      const eyeRName = pose.eyeR ?? eyeLName;
      const canBlink =
        !mergeShape && ["open", "wide", "shocked", "half", "squint", "droop"].includes(eyeLName);
      const shownL = blinking && canBlink ? "closed" : eyeLName;
      const shownR =
        blinking && canBlink && ["open", "wide", "half", "squint", "droop"].includes(eyeRName)
          ? "closed"
          : eyeRName;

      const featuresOn = !back && width > 0.3;
      features.setAttribute("opacity", featuresOn ? "1" : "0");
      mouth.style.opacity = featuresOn ? "1" : "0";

      if (mergeShape) {
        eyeL.style.opacity = "0";
        eyeR.style.opacity = "0";
        merged.style.opacity = "1";
        setPath(merged, "merged", mergedPath(av, mergeShape));
      } else {
        merged.style.opacity = "0";
        eyeL.style.opacity = "1";
        eyeR.style.opacity = "1";
        eyeL.setAttribute("transform", `translate(${Math.round(cur.ex)} ${Math.round(cur.ey)})`);
        eyeR.setAttribute("transform", `translate(${Math.round(cur.exR)} ${Math.round(cur.eyR)})`);
        const leftPath = eyeL.firstElementChild;
        const rightPath = eyeR.firstElementChild;
        if (leftPath) setPath(leftPath, "L", eyePath(av, shownL, "L"));
        if (rightPath) setPath(rightPath, "R", eyePath(av, shownR, "R"));
      }

      setPath(mouth, "mouth", mouthPath(av, pose.mouth ?? "neutral"));

      raf = requestAnimationFrame(render);
    };

    const kick = () => {
      if (!raf && !isAppIdle()) raf = requestAnimationFrame(render);
    };
    const stopWake = subscribeAppWake(kick);
    raf = requestAnimationFrame(render);

    return () => {
      stopWake();
      cancelAnimationFrame(raf);
      svg.removeEventListener("pointerdown", onPoke);
      svg.removeEventListener("pointerenter", onWake);
      window.removeEventListener("pointermove", onGaze);
      window.removeEventListener("pointermove", onPet);
    };
    // `expression` is handled through pendingRef so a mood change never tears
    // down the listeners. Everything else remounts the rig.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avatarId, follow, interactive, ambient, still, label, av]);

  return (
    <span className={cx("mascot", className)} style={{ width: size, height: size, ...palette }}>
      <svg
        ref={svgRef}
        viewBox={av.viewBox}
        className="mascot-svg"
        role="img"
        aria-label={`Lantas ${av.name} mascot`}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={av.clip[0]} y={av.clip[1]} width={av.clip[2]} height={av.clip[3]} />
          </clipPath>
        </defs>
        <g ref={stageRef}>
          <path ref={shadowRef} className="mascot-shadow" d={av.body} />
          <g ref={turnRef}>
            <path ref={bodyRef} className="mascot-body" d={av.body} />
            <g ref={featuresRef} clipPath={`url(#${clipId})`}>
              <g ref={eyeLRef}>
                <path className="mascot-ink" />
              </g>
              <g ref={eyeRRef}>
                <path className="mascot-ink" />
              </g>
              <path ref={mergedRef} className="mascot-ink" opacity={0} />
            </g>
            <path ref={mouthRef} className="mascot-ink" />
          </g>
        </g>
      </svg>
    </span>
  );
}

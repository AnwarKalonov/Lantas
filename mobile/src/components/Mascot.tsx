import React, { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import Svg, { ClipPath, Defs, G, Path, Rect } from "react-native-svg";
import { byName, eyePath, mergedPath, mouthPath, resolveAvatar } from "../lib/mascot";
import { useStore } from "../lib/store";
import { colors, MASCOT_BODY, MASCOT_INK, MASCOT_SHADOW } from "../theme";

/**
 * The Lantas mascot, the same shapes as the desktop app: the stepped cloud,
 * the face, and every mascot in the desktop library. Paths come from the
 * shared avatar specs, so a mascot picked on the computer looks the same here.
 */
export type MascotExpressionName =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "success"
  | "failure"
  | "bored"
  | "sleep";

const MOODS: Record<MascotExpressionName, string> = {
  idle: "idle",
  listening: "listening",
  thinking: "waiting-wrap",
  speaking: "speaking",
  success: "success",
  failure: "failure",
  bored: "bored",
  sleep: "sleep",
};

let clipSeq = 0;

export function Mascot({
  size = 84,
  expression = "idle",
  avatar,
}: {
  size?: number;
  expression?: MascotExpressionName;
  avatar?: string;
}) {
  const { state } = useStore();
  const settings = state.settings;
  const avatarId = avatar ?? settings.avatar ?? "cloud";
  const av = useMemo(
    () => resolveAvatar(avatarId, settings.customAvatars ?? []),
    [avatarId, settings.customAvatars],
  );
  const override = settings.avatarColors?.[avatarId];
  const palette = {
    body: override?.body ?? av.colors?.body ?? MASCOT_BODY,
    ink: override?.ink ?? av.colors?.ink ?? MASCOT_INK,
    shadow: override?.shadow ?? av.colors?.shadow ?? MASCOT_SHADOW,
  };
  const still = settings.reduceMotion;
  const clipId = useMemo(() => `mc${++clipSeq}`, []);
  const [frame, setFrame] = useState(0);
  const startRef = useRef(Date.now());
  const blinkAt = useRef(Date.now() + 2400);
  const blinkUntil = useRef(0);

  const moodName = MOODS[expression] ?? "idle";
  useEffect(() => {
    startRef.current = Date.now();
    setFrame((value) => value + 1);
  }, [moodName, avatarId, still]);

  useEffect(() => {
    if (still) return;
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      // ~30 fps is smooth for the pixel art and light on the battery.
      if (now - last >= 32) {
        last = now;
        if (now > blinkAt.current) {
          blinkUntil.current = now + 130;
          blinkAt.current = now + 2600 + Math.random() * 3000;
        }
        setFrame((value) => (value + 1) % 100000);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still]);

  const now = Date.now();
  const elapsed = still ? 400 : now - startRef.current;
  let expr = byName[moodName] ?? byName.idle;
  if (!expr.loop && expr.dur && elapsed > expr.dur + 200) {
    expr = byName.idle;
  }
  const pose = expr.frame(elapsed) ?? {};
  const blinking = !still && now < blinkUntil.current;
  const spin = pose.spin || 0;
  const cos = Math.cos(spin);
  const back = cos < 0;
  const width = Math.max(0.055, Math.abs(cos));
  const hx = pose.hx ?? 0;
  const hy = pose.hy ?? 0;
  const sx = pose.sx ?? 1;
  const sy = pose.sy ?? 1;
  const rot = pose.rot ?? 0;
  const ex = pose.ex ?? 0;
  const ey = pose.ey ?? 0;
  const exR = pose.exR ?? ex;
  const eyR = pose.eyR ?? ey;
  const merge = pose.merge ?? null;
  const eyeLName = pose.eyeL ?? "open";
  const eyeRName = pose.eyeR ?? eyeLName;
  const canBlink = !merge && ["open", "wide", "shocked", "half", "squint", "droop"].includes(eyeLName);
  const shownL = blinking && canBlink ? "closed" : eyeLName;
  const shownR =
    blinking && canBlink && ["open", "wide", "half", "squint", "droop"].includes(eyeRName) ? "closed" : eyeRName;
  const featuresOn = !back && width > 0.3;
  const [px, py] = av.pivot;
  void frame;

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Svg viewBox={av.viewBox} width={size} height={size}>
        <Defs>
          <ClipPath id={clipId}>
            <Rect x={av.clip[0]} y={av.clip[1]} width={av.clip[2]} height={av.clip[3]} />
          </ClipPath>
        </Defs>
        <G transform={`translate(${hx + (back ? -av.shadow[0] : av.shadow[0])} ${hy + av.shadow[1]})`}>
          <Path d={av.body} fill={palette.shadow} opacity={0.85 * (0.25 + 0.75 * width)} />
        </G>
        <G
          transform={`translate(${hx} ${hy}) translate(${px} ${py}) rotate(${rot.toFixed(2)}) scale(${(width * sx).toFixed(3)} ${sy.toFixed(3)}) translate(${-px} ${-py})`}
        >
          <Path d={av.body} fill={palette.body} />
          {featuresOn ? (
            <G clipPath={`url(#${clipId})`}>
              {merge ? (
                <Path d={mergedPath(av, merge)} fill={palette.ink} />
              ) : (
                <>
                  <G transform={`translate(${Math.round(ex)} ${Math.round(ey)})`}>
                    <Path d={eyePath(av, shownL, "L")} fill={palette.ink} />
                  </G>
                  <G transform={`translate(${Math.round(exR)} ${Math.round(eyR)})`}>
                    <Path d={eyePath(av, shownR, "R")} fill={palette.ink} />
                  </G>
                </>
              )}
              <Path d={mouthPath(av, pose.mouth ?? "neutral")} fill={palette.ink} />
            </G>
          ) : null}
        </G>
      </Svg>
    </View>
  );
}

/** Older name kept for the home and sidebar call sites. */
export function PixelCloud({ size = 84, expression = "idle" }: { size?: number; expression?: MascotExpressionName }) {
  return (
    <View>
      <Mascot size={size} expression={expression} />
    </View>
  );
}

/** A soft placeholder used while a screen loads. */
export const MascotColors = { body: MASCOT_BODY, ink: MASCOT_INK, shadow: MASCOT_SHADOW, bg: colors.bg };

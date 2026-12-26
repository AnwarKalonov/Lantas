import { useMemo, type CSSProperties } from "react";
import {
  eyePath,
  mouthPath,
  resolveAvatar,
  type AvatarSpec,
} from "../lib/mascot";
import type { Settings } from "../lib/types";
import { cx } from "../lib/util";

export type NotchMood =
  | "idle"
  | "working"
  | "success"
  | "curious"
  | "listening"
  | "speaking"
  | "error";
/** One of the small physical answers the character gives to a pointer. */
export type NotchReaction = "none" | "poke" | "dizzy" | "jump" | "gulp";

interface NotchCharacterProps {
  settings: Settings | null;
  mood?: NotchMood;
  size?: number;
  className?: string;
  label?: string;
  /** Where the pointer is, from -1 to 1 on each axis. */
  eye?: { x: number; y: number };
  reaction?: NotchReaction;
  onPoke?: () => void;
}

/**
 * The mascot, drawn small for the notch.
 *
 * The main app's Mascot is tied to the store and runs a full expression rig.
 * This is the same silhouette and eye/mouth grammar, just static paths plus a
 * little CSS life, so a 22px notch character still looks like the one Lantas
 * uses everywhere else.
 */
export function NotchCharacter({
  settings,
  mood = "idle",
  size = 24,
  className,
  label,
  eye,
  reaction = "none",
  onPoke,
}: NotchCharacterProps) {
  const avatarId = settings?.avatar ?? "cloud";
  const av = useMemo<AvatarSpec>(
    () => resolveAvatar(avatarId, settings?.customAvatars ?? []),
    [avatarId, settings?.customAvatars],
  );
  const colors = settings?.avatarColors?.[avatarId] ?? av.colors;
  const still = settings?.reduceMotion ?? false;

  const eyes =
    mood === "success"
      ? "happy"
      : mood === "working"
        ? "wide"
        : mood === "error"
          ? "droop"
          : mood === "curious"
            ? "wide"
            : "open";
  const mouth =
    mood === "success"
      ? "grin"
      : mood === "working"
        ? "tiny"
        : mood === "error"
          ? "frown"
          : mood === "curious"
            ? "tiny"
            : mood === "listening"
              ? "tiny"
              : "smile";
  // The pupils sit a little off centre, as if they looked at the pointer. The
  // offset is in the avatar's own units so it holds at every size.
  const eyeX = Math.max(-1, Math.min(1, eye?.x ?? 0)) * 1.7;
  const eyeY = Math.max(-1, Math.min(1, eye?.y ?? 0)) * 1.2;
  const look = eyeX || eyeY ? `translate(${eyeX.toFixed(2)} ${eyeY.toFixed(2)})` : undefined;
  const face = (
    <>
      <path
        d={avatarBodyShadow(av)}
        fill="var(--nn-mascot-shadow, rgba(0, 0, 0, 0.42))"
        opacity={0.55}
      />
      <path d={av.body} fill="var(--nn-mascot-body, #ece9df)" />
      <g transform={look}>
        <g className="nn-character-eyes">
          <path d={eyePath(av, eyes, "L")} fill="var(--nn-mascot-ink, #11110e)" />
          <path d={eyePath(av, eyes, "R")} fill="var(--nn-mascot-ink, #11110e)" />
        </g>
      </g>
      <path d={mouthPath(av, mouth)} fill="var(--nn-mascot-ink, #11110e)" />
    </>
  );

  return (
    <span
      className={cx(
        "nn-character",
        `is-${mood}`,
        reaction !== "none" && `is-${reaction}`,
        still && "is-still",
        className,
      )}
      onPointerDown={onPoke ? (event) => { event.stopPropagation(); onPoke(); } : undefined}
      style={
        {
          width: size,
          height: size,
          "--nn-mascot-body": colors?.body,
          "--nn-mascot-ink": colors?.ink,
          "--nn-mascot-shadow": colors?.shadow,
        } as CSSProperties
      }
      role="img"
      aria-label={label ?? `Lantas ${av.name} mascot, ${mood}`}
    >
      <svg
        viewBox={av.viewBox}
        width={size}
        height={size}
        className="nn-character-svg"
        aria-hidden="true"
      >
        {face}
      </svg>
      {mood === "working" && <span className="nn-character-spark" aria-hidden="true" />}
      {mood === "success" && <span className="nn-character-ring" aria-hidden="true" />}
      {mood === "listening" && <span className="nn-character-spark is-listen" aria-hidden="true" />}
    </span>
  );
}

/**
 * The mascot body shifted by its authored shadow vector. The main rig sets a
 * transform on a separate path; doing it in path coordinates keeps this SVG
 * free of transform-origin surprises at tiny sizes.
 */
function avatarBodyShadow(av: AvatarSpec): string {
  return shiftPath(av.body, av.shadow[0], av.shadow[1]);
}

function shiftPath(path: string, dx: number, dy: number): string {
  if (!dx && !dy) return path;
  // The authored silhouettes use absolute M/h/v/z segments only. Rewriting the
  // absolute move is enough to offset the whole path without parsing arcs.
  return path.replace(
    /M(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g,
    (_match, x: string, y: string) => `M${Number(x) + dx} ${Number(y) + dy}`,
  );
}

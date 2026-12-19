/**
 * Boring Notch's closed-notch visuals, ported to React.
 * Source: TheBoredTeam/boring.notch (components/AnimatedFace.swift,
 * components/Live activities/BoringBattery.swift, components/Notch/BoringHeader.swift).
 * GPL-3.0; see THIRD_PARTY_NOTICES.md.
 */
import type { CSSProperties } from "react";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

/**
 * MinimalFaceFeatures: two eyes, a nose and a smile that blinks every three
 * seconds. Boring Notch calls it the "cool face animation while inactive".
 */
export function BoringFace({ size = 24 }: { size?: number }) {
  return (
    <span
      className="bn-face"
      style={{ "--bn-face": `${size}px` } as CSSProperties}
      aria-hidden="true"
    >
      <span className="bn-face-eyes">
        <i />
        <i />
      </span>
      <span className="bn-face-mouth-wrap">
        <span className="bn-face-nose" />
        <svg className="bn-face-mouth" viewBox="0 0 14 10" fill="none">
          <path d="M0.5 4.5 Q7 10 13.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
    </span>
  );
}

/** Boring Notch's battery indicator for the open notch header. */
export function BoringBattery({
  level,
  charging,
  showPercentage,
  showIcons,
}: {
  level: number;
  charging: boolean;
  showPercentage: boolean;
  showIcons: boolean;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(level)));
  return (
    <span
      className={cx("bn-battery", charging && "is-charging", pct <= 20 && !charging && "is-low")}
      title={charging ? `Battery ${pct}%, charging` : `Battery ${pct}%`}
    >
      {showIcons ? (
        <Icon name={charging ? "bolt" : "battery"} size={13} />
      ) : (
        <span className="bn-battery-shell" aria-hidden="true">
          <span className="bn-battery-fill" style={{ width: `${pct}%` }} />
        </span>
      )}
      {showPercentage ? <span className="bn-battery-pct">{pct}%</span> : null}
    </span>
  );
}

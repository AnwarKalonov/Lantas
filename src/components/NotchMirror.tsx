import { useEffect, useRef, useState } from "react";
import { inTauri, openPrivacySettings } from "../lib/native";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

type MirrorShape = "circle" | "rounded";

export function NotchMirror() {
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [shape, setShape] = useState<MirrorShape>("circle");
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stop = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
    setStarting(false);
  };

  useEffect(() => stop, []);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setActive(true);
    } catch (reason) {
      const name = reason instanceof DOMException ? reason.name : "";
      setError(
        name === "NotAllowedError"
          ? "Camera access is off. Allow Lantas in System Settings → Privacy & Security → Camera."
          : name === "NotFoundError"
            ? "No camera was found on this Mac."
            : name === "NotReadableError"
              ? "The camera is busy in another app."
              : "The mirror could not start. Check camera access and try again.",
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="nn-mirror">
      <header className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="camera" size={12} /> Mirror
        </span>
        <div className="nn-mirror-shapes" role="group" aria-label="Mirror shape">
          <button
            type="button"
            className={cx(shape === "circle" && "is-active")}
            onClick={() => setShape("circle")}
            aria-label="Circular mirror"
            title="Circle"
          >
            <span className="nn-shape-icon is-circle" />
          </button>
          <button
            type="button"
            className={cx(shape === "rounded" && "is-active")}
            onClick={() => setShape("rounded")}
            aria-label="Rounded mirror"
            title="Rounded"
          >
            <span className="nn-shape-icon is-rounded" />
          </button>
        </div>
      </header>

      <div className={cx("nn-mirror-stage", `is-${shape}`, active && "is-live")}>
        <div className="nn-mirror-frame">
          <video
            ref={videoRef}
            className={cx("nn-mirror-video", active && "is-visible")}
            playsInline
            muted
            aria-label="Camera preview"
          />
          {!active && (
            <span className="nn-mirror-glyph">
              <Icon name="camera" size={22} />
            </span>
          )}
          <div className="nn-mirror-ring" aria-hidden="true" />
        </div>

        <div className="nn-mirror-side">
          {active ? (
            <div className="nn-mirror-controls">
              <span className="nn-mirror-live">
                <span className="nn-live-dot" /> Live
              </span>
              <button type="button" className="nn-btn" onClick={stop}>
                <Icon name="close" size={11} /> Stop
              </button>
            </div>
          ) : (
            <>
              <strong className="nn-mirror-title">Mirror off</strong>
              <p>The camera starts only when you ask.</p>
              <button
                type="button"
                className="nn-btn is-primary nn-mirror-open"
                onClick={() => void start()}
                disabled={starting}
              >
                <Icon name="camera" size={12} />
                {starting ? "Opening…" : "Open mirror"}
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="nn-mirror-error">
          <Icon name="alert" size={14} />
          <div>
            <strong>{error}</strong>
            {inTauri() && (
              <button
                type="button"
                className="nn-text-btn"
                onClick={() => void openPrivacySettings("camera")}
              >
                Open Camera settings <Icon name="external" size={9} />
              </button>
            )}
          </div>
        </div>
      )}

      <p className="nn-pane-note">Mirrored preview. Video never leaves this Mac.</p>
    </div>
  );
}

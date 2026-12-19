import type { NotchMedia } from "../lib/native";
import { formatDuration, type NotchTimerState } from "../lib/notch";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

interface NotchHomeProps {
  media: NotchMedia | null;
  mediaAt: number;
  now: Date;
  timer: NotchTimerState;
  /** Off until the user turns the countdown on in Settings → Notch. */
  showTimer: boolean;
  running: number;
  agendaItems: { title: string; start: string; calendar: string; kind: string }[];
  onStartTimer: (minutes?: number) => void;
  onResetTimer: () => void;
  onControl: (action: "playpause" | "next" | "previous") => void;
  onSeek: (position: number) => void;
  onOpenAgents: () => void;
  onOpenToday: () => void;
  onOpenMusic: () => void;
  /** Boring Notch: "Enable blur effect behind album art" (lightingEffect). */
  lighting?: boolean;
  /** Boring Notch: slider color (SliderColorEnum): white, albumArt or accent. */
  sliderColor?: "white" | "albumArt" | "accent";
}

export function NotchHome({
  media,
  mediaAt,
  now,
  timer,
  showTimer,
  running,
  agendaItems,
  onStartTimer,
  onResetTimer,
  onControl,
  onSeek,
  onOpenAgents,
  onOpenToday,
  onOpenMusic,
  lighting = true,
  sliderColor = "white",
}: NotchHomeProps) {
  const elapsed = media
    ? Math.min(
        media.duration || Number.POSITIVE_INFINITY,
        media.position + (media.playing ? (now.getTime() - mediaAt) / 1000 : 0),
      )
    : 0;
  const progress = media && media.duration > 0 ? Math.min(100, (elapsed / media.duration) * 100) : 0;
  const remaining = timer.endsAt
    ? Math.max(0, (timer.endsAt - now.getTime()) / 1000)
    : timer.remaining;

  const today = key(now);
  const todaysEvents = agendaItems
    .filter((item) => item.kind === "event" && item.start && key(new Date(item.start)) === today)
    .sort((left, right) => left.start.localeCompare(right.start));
  const upcoming = todaysEvents.slice(0, 3);

  return (
    <div className="nn-home">
      <section className="nn-player">
        {/* Boring Notch draws the artwork twice: a blurred copy behind, the sharp one in front. */}
        {lighting && media?.artwork && media.playing && (
          <img className="nn-player-glow" src={media.artwork} alt="" aria-hidden="true" />
        )}
        <button
          type="button"
          className={cx("nn-art-wrap", !media?.playing && "is-paused")}
          onClick={onOpenMusic}
          aria-label={media ? `Open ${media.app}` : "Open Music"}
          title={media ? `Open ${media.app}` : "Open Music"}
        >
          {media?.artwork ? (
            <img
              className="nn-art"
              src={media.artwork}
              alt=""
              draggable={false}
              onError={(event) => {
                event.currentTarget.style.display = "none";
              }}
            />
          ) : (
            <span className="nn-art is-placeholder">
              <Icon name="music" size={30} />
            </span>
          )}
          {media?.playing && (
            <span className="nn-equalizer" aria-hidden="true">
              {[0, 1, 2, 3].map((bar) => (
                <span key={bar} style={{ animationDelay: `${bar * 110}ms` }} />
              ))}
            </span>
          )}
        </button>

        <div className="nn-player-main">
          <div className="nn-player-text">
            <strong className="nn-track">{media?.title || "Nothing playing"}</strong>
            <span className="nn-artist">
              {media?.artist || "Start a track in Music or Spotify"}
            </span>
          </div>

          <button
            type="button"
            className={cx("nn-slider", `is-${sliderColor}`)}
            onClick={(event) => {
              if (!media || !media.duration) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
              onSeek(ratio * media.duration);
            }}
            aria-label="Seek"
            title="Seek"
          >
            <span className="nn-slider-track">
              <span className="nn-slider-fill" style={{ width: `${progress}%` }} />
            </span>
            <span className="nn-slider-knob" style={{ left: `${progress}%` }} aria-hidden="true" />
          </button>

          <div className="nn-times">
            <span>{media ? formatDuration(elapsed) : "0:00"}</span>
            <span>{media ? formatDuration(media.duration) : "0:00"}</span>
          </div>

          <div className="nn-transport">
            <button
              type="button"
              className="nn-hover-btn"
              onClick={() => onControl("previous")}
              aria-label="Previous track"
              disabled={!media}
            >
              <Icon name="skipBack" size={15} />
            </button>
            <button
              type="button"
              className="nn-hover-btn is-play"
              onClick={() => onControl("playpause")}
              aria-label={media?.playing ? "Pause" : "Play"}
              disabled={!media}
            >
              <Icon name={media?.playing ? "pause" : "play"} size={18} />
            </button>
            <button
              type="button"
              className="nn-hover-btn"
              onClick={() => onControl("next")}
              aria-label="Next track"
              disabled={!media}
            >
              <Icon name="skipForward" size={15} />
            </button>
          </div>
        </div>
      </section>

      <section className="nn-day">
        <header className="nn-day-head">
          <span className="nn-day-kicker">Up next</span>
          <span className="nn-day-date">
            {now.toLocaleDateString([], { weekday: "short" })} {now.getDate()}
          </span>
        </header>

        <div className="nn-day-list">
          {upcoming.length === 0 ? (
            <div className="nn-day-empty">
              <span>No events today</span>
              <button type="button" className="nn-link" onClick={onOpenToday}>
                Open Calendar
              </button>
            </div>
          ) : (
            upcoming.map((event, index) => (
              <button
                key={`${event.start}-${event.title}`}
                type="button"
                className={cx(
                  "nn-day-event",
                  index === 0 && "is-next",
                  new Date(event.start).getTime() < now.getTime() - 300_000 && "is-past",
                )}
                onClick={onOpenToday}
                title={`${event.title} · ${event.calendar}`}
              >
                <span className="nn-day-event-time">{eventTime(event.start)}</span>
                <span className="nn-day-event-title">{event.title}</span>
                <span className="nn-day-event-cal">{event.calendar}</span>
              </button>
            ))
          )}
        </div>

        {upcoming.length > 0 && upcoming.length < 3 && (
          <button type="button" className="nn-link nn-day-more" onClick={onOpenToday}>
            All of today <Icon name="chevronRight" size={10} />
          </button>
        )}
      </section>

      <div className={cx("nn-dock", !showTimer && "is-timerless")}>
        {showTimer && (
          <div className={cx("nn-chip", timer.endsAt !== null && "is-live")}>
            <button
              type="button"
              className="nn-chip-btn"
              onClick={() => onStartTimer()}
              onDoubleClick={onResetTimer}
              aria-label={timer.endsAt ? "Pause the timer" : "Start the timer"}
              title={timer.endsAt ? "Pause" : "Start"}
            >
              <Icon name="clock" size={12} />
              <span>{formatDuration(remaining)}</span>
            </button>
            <span className="nn-chip-sep" />
            {[5, 15, 25, 50].map((minutes) => (
              <button
                key={minutes}
                type="button"
                className={cx(
                  "nn-chip-preset",
                  timer.duration === minutes * 60 && "is-active",
                )}
                onClick={() => onStartTimer(minutes)}
                aria-label={`Start a ${minutes} minute timer`}
              >
                {minutes}m
              </button>
            ))}
          </div>
        )}

        <button type="button" className="nn-chip-btn is-agent" onClick={onOpenAgents}>
          <span className={cx("nn-dot", running === 0 && "is-idle")} />
          {running > 0 ? `${running} running` : "No agents"}
        </button>
      </div>
    </div>
  );
}

function key(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function eventTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

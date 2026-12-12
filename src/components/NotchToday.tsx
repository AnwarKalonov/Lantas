import { useMemo, useState } from "react";
import type { NotchAgenda, NotchAgendaItem } from "../lib/native";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

interface NotchTodayProps {
  agenda: NotchAgenda | null;
  loading: boolean;
  now: Date;
  onRefresh: () => void;
  onOpenApp: (name: "Calendar" | "Reminders") => void;
}

export function NotchToday({
  agenda,
  loading,
  now,
  onRefresh,
  onOpenApp,
}: NotchTodayProps) {
  const [selected, setSelected] = useState(() => startOfDay(new Date()));
  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now);
      date.setDate(date.getDate() + index - 2);
      return date;
    });
  }, [now]);

  const selectedKey = dayKey(selected);
  const items = agenda?.items ?? [];
  const events = items
    .filter(
      (item) =>
        item.kind === "event" &&
        item.start &&
        dayKey(new Date(item.start)) === selectedKey,
    )
    .sort((left, right) => left.start.localeCompare(right.start));
  const reminders = items.filter(
    (item) =>
      item.kind === "reminder" &&
      !item.completed &&
      (!item.start || dayKey(new Date(item.start)) === selectedKey),
  );
  const error = agenda?.error ?? null;

  return (
    <div className={cx("nn-today", reminders.length > 0 && "has-side")}>
      <header className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="calendar" size={12} /> Today
        </span>
        <div className="nn-pane-actions">
          <button
            type="button"
            className="nn-link"
            onClick={() => setSelected(startOfDay(new Date()))}
          >
            Today
          </button>
          <button
            type="button"
            className="nn-round is-small"
            onClick={onRefresh}
            aria-label="Refresh calendar"
            title="Refresh"
          >
            <Icon name="refresh" size={12} className={loading ? "is-spinning" : undefined} />
          </button>
        </div>
      </header>

      <div className="nn-date-strip" role="tablist" aria-label="Days">
        {days.map((date) => {
          const active = dayKey(date) === selectedKey;
          const today = dayKey(date) === dayKey(new Date());
          return (
            <button
              key={dayKey(date)}
              type="button"
              role="tab"
              aria-selected={active}
              className={cx("nn-date", active && "is-active", today && "is-today")}
              onClick={() => setSelected(startOfDay(date))}
            >
              <span>{date.toLocaleDateString([], { weekday: "short" }).slice(0, 2)}</span>
              <strong>{date.getDate()}</strong>
              {items.some(
                (item) =>
                  item.kind === "event" &&
                  item.start &&
                  dayKey(new Date(item.start)) === dayKey(date),
              ) && <i className="nn-date-dot" />}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="nn-today-error">
          <span className="nn-error-icon">
            <Icon name="calendar" size={15} />
          </span>
          <div>
            <strong>Calendar isn’t available</strong>
            <p>{error}</p>
          </div>
          <div className="nn-today-error-actions">
            <button type="button" className="nn-btn is-primary" onClick={() => onOpenApp("Calendar")}>
              Open Calendar
            </button>
            <button type="button" className="nn-btn" onClick={() => onOpenApp("Reminders")}>
              Reminders
            </button>
          </div>
        </div>
      )}

      <section className="nn-agenda-section">
        {events.length === 0 ? (
          <div className="nn-agenda-empty">
            <span className="nn-empty-orb">
              <Icon name="calendar" size={17} />
            </span>
            <strong>Nothing scheduled</strong>
            <p>Open Calendar to add an event.</p>
          </div>
        ) : (
          <div className="nn-event-list">
            {events.slice(0, 6).map((item) => (
              <EventRow key={item.id} item={item} />
            ))}
          </div>
        )}
      </section>

      {reminders.length > 0 && (
        <section className="nn-agenda-section is-side">
          <div className="nn-section-label">
            <span>Reminders</span>
            <span>{reminders.length}</span>
          </div>
          <div className="nn-reminder-list">
            {reminders.slice(0, 4).map((item) => (
              <div key={item.id} className="nn-reminder">
                <span className="nn-reminder-circle" />
                <span>{item.title}</span>
                <span className="nn-reminder-time">
                  {item.start ? eventTime(item.start) : item.calendar}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

    </div>
  );
}

function EventRow({ item }: { item: NotchAgendaItem }) {
  return (
    <div className="nn-event">
      <div className="nn-event-time">
        {item.allDay ? (
          <span>All day</span>
        ) : (
          <>
            <strong>{eventTime(item.start)}</strong>
            <span>{eventTime(item.end)}</span>
          </>
        )}
      </div>
      <span className="nn-event-line" />
      <div className="nn-event-copy">
        <strong>{item.title}</strong>
        <span>{item.calendar || "Calendar"}</span>
      </div>
    </div>
  );
}

function startOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function eventTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

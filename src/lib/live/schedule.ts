/**
 * Routine schedules: `cron:<expr>`, `every:<seconds>` or `at:<ISO 8601>`.
 *
 * Ported from Fazm's acp-bridge/src/schedule.mjs (MIT; Fazm).
 * See THIRD_PARTY_NOTICES.md.
 */

/**
 * Compute the next fire time for a schedule string.
 * Returns a Date, or null if there is no next fire (one-shot already past).
 */
export function computeNextRun(schedule: string, fromDate: Date = new Date()): Date | null {
  if (!schedule) return null;
  const colon = schedule.indexOf(":");
  if (colon < 0) return null;
  const kind = schedule.slice(0, colon);
  const rest = schedule.slice(colon + 1).trim();

  if (kind === "every") {
    const sec = Number.parseInt(rest, 10);
    if (!Number.isFinite(sec) || sec <= 0) return null;
    return new Date(fromDate.getTime() + sec * 1000);
  }

  if (kind === "at") {
    const t = new Date(rest);
    if (Number.isNaN(t.getTime())) return null;
    return t > fromDate ? t : null;
  }

  if (kind === "cron") {
    return nextCronFire(rest, fromDate);
  }

  return null;
}

/** Return null on success, or a string explaining why the schedule is invalid. */
export function validateSchedule(schedule: unknown): string | null {
  if (typeof schedule !== "string" || !schedule.includes(":")) {
    return 'schedule must be one of "cron:<expr>", "every:<seconds>", or "at:<ISO 8601>"';
  }
  const next = computeNextRun(schedule, new Date());
  if (next === null) {
    if (schedule.startsWith("at:")) return "absolute timestamp is in the past";
    return "schedule string failed to parse — check format and field ranges";
  }
  return null;
}

function nextCronFire(expr: string, fromDate: Date): Date | null {
  const parts = expr.split(/\s+/);
  if (parts.length !== 5) return null;
  const [minP, hourP, domP, monP, dowP] = parts;
  const mins = expandField(minP, 0, 59);
  const hours = expandField(hourP, 0, 23);
  const doms = expandField(domP, 1, 31);
  const mons = expandField(monP, 1, 12);
  const dowExpanded = expandField(dowP, 0, 6);
  if (!mins || !hours || !doms || !mons || !dowExpanded) return null;
  const dows = dowExpanded.map((d) => (d === 7 ? 0 : d));

  const start = new Date(fromDate.getTime() + 60 * 1000);
  start.setSeconds(0, 0);
  const limit = new Date(start.getTime() + 366 * 24 * 60 * 60 * 1000);

  for (let t = start.getTime(); t < limit.getTime(); t += 60 * 1000) {
    const d = new Date(t);
    if (!mins.includes(d.getMinutes())) continue;
    if (!hours.includes(d.getHours())) continue;
    if (!mons.includes(d.getMonth() + 1)) continue;
    const domAny = domP === "*";
    const dowAny = dowP === "*";
    const domMatch = doms.includes(d.getDate());
    const dowMatch = dows.includes(d.getDay());
    if (domAny && dowAny) return d;
    if (domAny) {
      if (dowMatch) return d;
      continue;
    }
    if (dowAny) {
      if (domMatch) return d;
      continue;
    }
    // Standard cron: when both fields are restricted, EITHER match qualifies.
    if (domMatch || dowMatch) return d;
  }
  return null;
}

function expandField(field: string, min: number, max: number): number[] | null {
  const out = new Set<number>();
  for (const part of field.split(",")) {
    const stepIdx = part.indexOf("/");
    let step = 1;
    let body = part;
    if (stepIdx >= 0) {
      step = Number.parseInt(part.slice(stepIdx + 1), 10);
      body = part.slice(0, stepIdx);
      if (!Number.isFinite(step) || step <= 0) return null;
    }
    let lo = min;
    let hi = max;
    if (body !== "*") {
      const dash = body.indexOf("-");
      if (dash >= 0) {
        lo = Number.parseInt(body.slice(0, dash), 10);
        hi = Number.parseInt(body.slice(dash + 1), 10);
      } else {
        lo = hi = Number.parseInt(body, 10);
      }
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
      if (lo < min || hi > max || lo > hi) return null;
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

/** A short human summary of a schedule; falls back to the raw string. */
export function describeSchedule(schedule: string): string {
  try {
    if (typeof schedule !== "string" || !schedule) return String(schedule ?? "");
    const colon = schedule.indexOf(":");
    if (colon < 0) return schedule;
    const kind = schedule.slice(0, colon);
    const rest = schedule.slice(colon + 1).trim();

    if (kind === "every") {
      const sec = Number.parseInt(rest, 10);
      if (!Number.isFinite(sec) || sec <= 0) return schedule;
      if (sec % 86400 === 0) {
        const days = sec / 86400;
        return days === 1 ? "Every day" : `Every ${days} days`;
      }
      if (sec % 3600 === 0) {
        const hours = sec / 3600;
        return hours === 1 ? "Every hour" : `Every ${hours} hours`;
      }
      if (sec % 60 === 0) {
        const minutes = sec / 60;
        return minutes === 1 ? "Every minute" : `Every ${minutes} minutes`;
      }
      return sec === 1 ? "Every second" : `Every ${sec} seconds`;
    }

    if (kind === "at") {
      const t = new Date(rest);
      if (Number.isNaN(t.getTime())) return schedule;
      return `At ${t.toLocaleString()}`;
    }

    if (kind === "cron") {
      const parts = rest.split(/\s+/);
      if (parts.length !== 5) return schedule;
      const [minP, hourP, domP, monP, dowP] = parts;
      const pad = (value: number) => String(value).padStart(2, "0");
      const minNum = /^\d{1,2}$/.test(minP) ? Number.parseInt(minP, 10) : null;
      const hourNum = /^\d{1,2}$/.test(hourP) ? Number.parseInt(hourP, 10) : null;
      const minStep = /^\*\/(\d{1,2})$/.exec(minP);
      const plainDay = domP === "*" && monP === "*";

      if (rest === "* * * * *") return "Every minute";
      if (minStep && hourP === "*" && plainDay && dowP === "*") {
        const step = Number.parseInt(minStep[1], 10);
        if (step > 0) return step === 1 ? "Every minute" : `Every ${step} minutes`;
      }
      if (minNum !== null && hourP === "*" && plainDay) {
        if (dowP === "*") return minNum === 0 ? "Every hour" : `Every hour at :${pad(minNum)}`;
        if (dowP === "1-5") {
          return `Every weekday at :${pad(minNum)} past the hour`;
        }
      }
      if (
        minNum !== null &&
        hourNum !== null &&
        minNum >= 0 &&
        minNum <= 59 &&
        hourNum >= 0 &&
        hourNum <= 23 &&
        plainDay
      ) {
        const time = `${pad(hourNum)}:${pad(minNum)}`;
        if (dowP === "*") return `Every day at ${time}`;
        if (dowP === "1-5") return `Every weekday at ${time}`;
        const days = expandField(dowP, 0, 6);
        if (days && days.length === 7) return `Every day at ${time}`;
        if (days && days.length === 1) {
          const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
          return `Every ${names[days[0] % 7]} at ${time}`;
        }
      }
      return `Cron: ${rest}`;
    }
  } catch {
    /* fall through to the raw schedule */
  }
  return schedule;
}

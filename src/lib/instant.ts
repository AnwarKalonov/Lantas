/**
 * Instant answers for questions a language model should never be needed for:
 * the clock, the date and the day. These run locally in under a millisecond.
 */

const CITY_ZONES: Array<[RegExp, string, string]> = [
  [/\b(london|uk|britain|england)\b/i, "Europe/London", "London"],
  [/\b(paris|france)\b/i, "Europe/Paris", "Paris"],
  [/\b(berlin|germany|munich|frankfurt)\b/i, "Europe/Berlin", "Berlin"],
  [/\b(madrid|spain)\b/i, "Europe/Madrid", "Madrid"],
  [/\b(rome|milan|italy)\b/i, "Europe/Rome", "Rome"],
  [/\b(amsterdam|netherlands)\b/i, "Europe/Amsterdam", "Amsterdam"],
  [/\b(moscow|russia)\b/i, "Europe/Moscow", "Moscow"],
  [/\b(istanbul|turkey)\b/i, "Europe/Istanbul", "Istanbul"],
  [/\b(dubai|uae|emirates)\b/i, "Asia/Dubai", "Dubai"],
  [/\b(mumbai|delhi|india|bangalore|bengaluru)\b/i, "Asia/Kolkata", "India"],
  [/\b(singapore)\b/i, "Asia/Singapore", "Singapore"],
  [/\b(hong kong)\b/i, "Asia/Hong_Kong", "Hong Kong"],
  [/\b(beijing|shanghai|china)\b/i, "Asia/Shanghai", "China"],
  [/\b(tokyo|japan|osaka)\b/i, "Asia/Tokyo", "Tokyo"],
  [/\b(seoul|korea)\b/i, "Asia/Seoul", "Seoul"],
  [/\b(sydney|melbourne|australia)\b/i, "Australia/Sydney", "Sydney"],
  [/\b(new york|nyc|boston|miami|toronto|montreal)\b/i, "America/New_York", "New York"],
  [/\b(chicago|dallas|houston)\b/i, "America/Chicago", "Chicago"],
  [/\b(denver)\b/i, "America/Denver", "Denver"],
  [/\b(los angeles|la|san francisco|seattle|vancouver|portland)\b/i, "America/Los_Angeles", "Los Angeles"],
  [/\b(mexico city|mexico)\b/i, "America/Mexico_City", "Mexico City"],
  [/\b(sao paulo|são paulo|brazil)\b/i, "America/Sao_Paulo", "São Paulo"],
  [/\b(buenos aires|argentina)\b/i, "America/Argentina/Buenos_Aires", "Buenos Aires"],
  [/\b(lagos|nigeria)\b/i, "Africa/Lagos", "Lagos"],
  [/\b(cairo|egypt)\b/i, "Africa/Cairo", "Cairo"],
  [/\b(johannesburg|south africa)\b/i, "Africa/Johannesburg", "Johannesburg"],
];

function clock(date: Date, zone?: string, withSeconds = false): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      ...(withSeconds ? { second: "2-digit" } : {}),
      timeZone: zone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      ...(withSeconds ? { second: "2-digit" } : {}),
    }).format(date);
  }
}

function calendar(date: Date, zone?: string, short = false): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      weekday: short ? undefined : "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: zone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(date);
  }
}

/** Normalizes the text so "what's the time?" and "what is the time" match. */
function clean(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/g, "")
    .trim();
}

/**
 * Returns a short spoken-style answer for a clock/date question, or null when
 * the message asks for anything else. The model is never called for a match.
 */
export function instantAnswer(raw: string, now = new Date()): string | null {
  const text = clean(raw)
    .replace(/^(hey|hi|ok|okay)\s+(lantas|buffy)[,\s]+/i, "")
    .replace(/\s*(please|thanks|thank you)$/i, "")
    .trim();
  if (!text || text.length > 90) return null;

  const place = /\b(?:in|for)\s+([a-z .'-]+)$/i.exec(text);
  let zone: string | undefined;
  let placeLabel = "";
  let main = text;
  if (place) {
    const candidate = place[1].trim();
    const match = CITY_ZONES.find(([pattern]) => pattern.test(candidate));
    if (match) {
      zone = match[1];
      placeLabel = match[2];
      main = text.slice(0, place.index).trim();
    } else if (/\b(time|date|day)\b/i.test(text) && /^(what|tell|current|today)/i.test(text)) {
      // A city we do not know: let the model answer with live knowledge.
      return null;
    }
  }

  const asksTime = /\b(what'?s?|what is|tell me|give me|current|check)?\s*(the\s+)?(time|clock)\b/.test(main) &&
    /\b(what|tell|current|time now|time is it|time please|got the time)\b/.test(main);
  const asksDate = /\b(date|today'?s date|what day is (it|today)|what is today|what'?s today)\b/.test(main);
  const asksDay = /\bwhat day (is it|is today|are we on)\b/.test(main);
  const asksNow = /^(what time is it|what'?s the time|what is the time|what'?s the date|what is the date|what day is it|what day is today|what'?s today'?s date|today'?s date|what time and date is it|what'?s the time and date)$/.test(main);

  if (!asksTime && !asksDate && !asksDay && !asksNow) return null;
  if (/\b(what time|when|how long|how many|how much|why|who|where)\b/.test(main) && !asksNow) {
    // "What time did the meeting start" or "what day was that" is not a clock question.
    if (!/\b(what time is it|what'?s the time|what is the time|what'?s the date|what is the date|what day is it|what day is today|today'?s date)\b/.test(main)) {
      return null;
    }
  }

  const where = zone ? ` in ${placeLabel}` : "";
  if ((asksTime || asksNow) && (asksDate || asksDay) && /date|day/.test(main)) {
    return `It is ${clock(now, zone)}${where} on ${calendar(now, zone)}.`;
  }
  if (asksDate || asksDay) {
    return zone
      ? `In ${placeLabel} it is ${calendar(now, zone)}.`
      : `Today is ${calendar(now)}.`;
  }
  if (asksTime) {
    return `It is ${clock(now, zone)}${where}.`;
  }
  return null;
}

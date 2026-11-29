// Einfache Zähler mit festen Zeitfenstern, nur im Arbeitsspeicher (wie beim Wächter).
// Pro Person, pro Team und global – nicht pro IP, weil im Schulnetz die ganze Klasse
// dieselbe öffentliche IP hat.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const buckets = new Map(); // key -> { window, count, windowMs }

function peekOk(key, windowMs, max) {
  const window = Math.floor(Date.now() / windowMs);
  const entry = buckets.get(key);
  return !entry || entry.window !== window || entry.count < max;
}

function hit(key, windowMs) {
  const window = Math.floor(Date.now() / windowMs);
  const entry = buckets.get(key);
  if (!entry || entry.window !== window) buckets.set(key, { window, count: 1, windowMs });
  else entry.count += 1;
}

/**
 * Prüft mehrere Limits auf einmal und zählt nur, wenn alle frei sind.
 * @param {Array<[string, number, number, string]>} checks [key, windowMs, max, art]
 * @returns {null | string} die Art des ersten erreichten Limits
 */
export function check(checks) {
  for (const [key, ms, max, kind] of checks) {
    if (!peekOk(key, ms, max)) return kind;
  }
  for (const [key, ms] of checks) hit(key, ms);
  return null;
}

export function checkSimple(key, max, windowMs = MINUTE) {
  return check([[key, windowMs, max, "limit"]]) === null;
}

/** Globale Limits für Modellaufrufe (alle Klassen zusammen). */
export function globalChecks(limits) {
  return [
    ["g:h", HOUR, limits.globalPerHour, "global"],
    ["g:d", DAY, limits.globalPerDay, "global"],
  ];
}

// Mindestabstand zwischen zwei Aufrufen (z. B. Coach).
const lastCall = new Map();
export function spacing(key, ms) {
  const now = Date.now();
  const last = lastCall.get(key) ?? 0;
  if (now - last < ms) return Math.ceil((ms - (now - last)) / 1000);
  lastCall.set(key, now);
  return 0;
}

// Alte Einträge aufräumen, damit der Speicher nicht wächst.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets) {
    if (Math.floor(now / entry.windowMs) !== entry.window) buckets.delete(key);
  }
  for (const [key, t] of lastCall) if (now - t > DAY) lastCall.delete(key);
}, 5 * MINUTE).unref();

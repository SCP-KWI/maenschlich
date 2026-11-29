// Menschliches Tempo: Lesen, dann Tippen. Gilt für Bots in den Runden (Server wartet)
// und im Testchat und Übungsmodus (der Browser wartet). Werte aus Beobachtung:
// Jugendliche tippen auf dem Handy etwa 3–5 Zeichen pro Sekunde.

import { config } from "./config.js";

/** Lesezeit für die Nachricht des Gegenübers (ms). */
export function readingMs(incoming, rng = Math.random) {
  const base = 900 + rng() * 1100 + Math.min(1800, String(incoming ?? "").length * 18);
  return Math.round(base * config.timeScale);
}

/** Tippzeit für eine eigene Nachricht (ms). */
export function typingMs(text, rng = Math.random) {
  const speed = 3.2 + rng() * 1.8; // Zeichen pro Sekunde
  const ms = (String(text).length / speed) * 1000 + 300 + rng() * 500;
  return Math.round(Math.min(16_000, Math.max(900, ms)) * config.timeScale);
}

/** Zerlegt eine Bot-Antwort in höchstens drei Sprechblasen (an Zeilenumbrüchen). */
export function splitBubbles(text) {
  const parts = String(text)
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 3) return parts;
  return [...parts.slice(0, 2), parts.slice(2).join(" ")];
}

/**
 * Plan für die Anzeige: pro Blase Pause davor und Tippdauer.
 * @param {number} alreadyMs schon vergangene Zeit (Antwortzeit der API). Sie zählt zur Lese-
 *   und Tippzeit, damit eine langsame API die Antwort nicht zusätzlich verzögert.
 */
export function bubblePlan(text, incoming, alreadyMs = 0, rng = Math.random) {
  const read = readingMs(incoming, rng);
  const minType = Math.round(600 * config.timeScale);
  return splitBubbles(text).map((b, i) => {
    const type = typingMs(b, rng);
    if (i > 0) return { text: b, pauseMs: Math.round((350 + rng() * 700) * config.timeScale), typeMs: type };
    const pause = Math.max(0, read - alreadyMs);
    const left = read + type - alreadyMs - pause;
    return { text: b, pauseMs: pause, typeMs: Math.max(minType, left) };
  });
}

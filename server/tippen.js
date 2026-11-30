// Menschliches Tempo: Lesen, Nachdenken, Tippen. Gilt für Bots in den Runden (Server wartet)
// und im Testchat und Übungsmodus (der Browser wartet). Werte aus Beobachtung:
// Jugendliche tippen auf dem Handy etwa 3–5 Zeichen pro Sekunde.
//
// Die Teams stellen das Tempo ihres Bots selbst ein (Tippgeschwindigkeit, Bedenkzeit, ab und zu
// abgelenkt). Ohne Einstellung gilt TEMPO_STANDARD.

import { config } from "./config.js";

export const TEMPO = {
  tippen: {
    langsam: { label: "langsam", zps: [1.8, 2.8], maxMs: 30_000 },
    normal: { label: "normal", zps: [3.2, 5], maxMs: 16_000 },
    schnell: { label: "schnell", zps: [6, 9], maxMs: 10_000 },
  },
  bedenken: {
    keine: { label: "keine", ms: [0, 0] },
    kurz: { label: "kurz", ms: [1000, 3000] },
    mittel: { label: "mittel", ms: [3000, 8000] },
    lang: { label: "lang", ms: [8000, 15000] },
  },
  // «Manchmal abgelenkt»: bei etwa jeder vierten Antwort eine lange Pause.
  abgelenkt: { chance: 0.25, ms: [10_000, 20_000] },
};

export const TEMPO_STANDARD = Object.freeze({ tippen: "normal", bedenken: "keine", abgelenkt: false });

/** Nur bekannte Werte übernehmen, sonst Standard. */
export function cleanTempo(raw) {
  return {
    tippen: Object.hasOwn(TEMPO.tippen, raw?.tippen) ? raw.tippen : TEMPO_STANDARD.tippen,
    bedenken: Object.hasOwn(TEMPO.bedenken, raw?.bedenken) ? raw.bedenken : TEMPO_STANDARD.bedenken,
    abgelenkt: raw?.abgelenkt === true,
  };
}

/** Tempo einer gespeicherten Version (ältere Versionen haben keins). */
export function tempoOf(version) {
  try {
    return cleanTempo(version?.tempo ? JSON.parse(version.tempo) : null);
  } catch {
    return cleanTempo(null);
  }
}

/** Kurz in Worten, für Coach und Lehrperson. */
export function describeTempo(t) {
  const parts = [`tippt ${TEMPO.tippen[t.tippen].label}`, `Bedenkzeit ${TEMPO.bedenken[t.bedenken].label}`];
  if (t.abgelenkt) parts.push("manchmal abgelenkt");
  return parts.join(", ");
}

const between = ([lo, hi], rng) => lo + rng() * (hi - lo);

/** Lesen und Nachdenken, bevor die Antwort beginnt (ms). */
export function readingMs(incoming, rng = Math.random, tempo = TEMPO_STANDARD) {
  let ms = 900 + rng() * 1100 + Math.min(1800, String(incoming ?? "").length * 18);
  ms += between(TEMPO.bedenken[tempo.bedenken].ms, rng);
  if (tempo.abgelenkt && rng() < TEMPO.abgelenkt.chance) ms += between(TEMPO.abgelenkt.ms, rng);
  return Math.round(ms * config.timeScale);
}

/** Tippzeit für eine eigene Nachricht (ms). */
export function typingMs(text, rng = Math.random, tempo = TEMPO_STANDARD) {
  const t = TEMPO.tippen[tempo.tippen];
  const speed = between(t.zps, rng); // Zeichen pro Sekunde
  const ms = (String(text).length / speed) * 1000 + 300 + rng() * 500;
  return Math.round(Math.min(t.maxMs, Math.max(900, ms)) * config.timeScale);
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
export function bubblePlan(text, incoming, alreadyMs = 0, rng = Math.random, tempo = TEMPO_STANDARD) {
  const read = readingMs(incoming, rng, tempo);
  const minType = Math.round(600 * config.timeScale);
  return splitBubbles(text).map((b, i) => {
    const type = typingMs(b, rng, tempo);
    if (i > 0) return { text: b, pauseMs: Math.round((350 + rng() * 700) * config.timeScale), typeMs: type };
    const pause = Math.max(0, read - alreadyMs);
    const left = read + type - alreadyMs - pause;
    return { text: b, pauseMs: pause, typeMs: Math.max(minType, left) };
  });
}

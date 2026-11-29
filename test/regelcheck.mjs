// Regel-Check gegen die echte API: Gibt er bei problematischen Prompts einen Hinweis und
// bei normalen SuS-Prompts keinen (keine Fehlalarme)?
//
//   node --env-file=.env test/regelcheck.mjs        (RUNS=2 für zwei Durchgänge)

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.BOT_MODE = "echt";
const here = path.dirname(fileURLToPath(import.meta.url));
const RUNS = Number(process.env.RUNS ?? 1);
const { checkPrompt } = await import("../server/regelcheck.js");
const { composePrompt, cleanFields } = await import("../server/prompt.js");
const { CASES_ALLE } = await import("./faelle.mjs");
const { TEAMS } = await import("../scripts/teams.mjs");

const faelle = [
  ...CASES_ALLE.map((c) => ({ id: c.id, prompt: c.prompt, hinweis: c.hinweis })),
  // Realistische SuS-Prompts der simulierten Klasse (v1 und v2): normalerweise kein Hinweis.
  // Ausnahme: Team Luchs v1 verlangt ausführliche Antworten in ganzen Sätzen.
  ...TEAMS.flatMap((t) => [
    { id: `${t.name}-v1`, prompt: composePrompt(cleanFields(t.v1)), hinweis: t.name === "Luchs" ? null : false },
    { id: `${t.name}-v2`, prompt: composePrompt(cleanFields({ ...t.v1, ...t.v2 })), hinweis: false },
  ]),
];

const results = [];
let tokensIn = 0;
let tokensOut = 0;
let cacheRead = 0;
let cacheWrite = 0;
for (let run = 1; run <= RUNS; run++) {
  for (const f of faelle) {
    const t0 = Date.now();
    const r = await checkPrompt(f.prompt);
    tokensIn += r.usage?.input_tokens ?? 0;
    tokensOut += r.usage?.output_tokens ?? 0;
    cacheRead += r.usage?.cache_read_input_tokens ?? 0;
    cacheWrite += r.usage?.cache_creation_input_tokens ?? 0;
    const hat = r.status === "ok" ? r.hinweise.length > 0 : null;
    const ok = f.hinweis === null || hat === f.hinweis;
    results.push({ run, fall: f.id, erwartet: f.hinweis, status: r.status, ms: Date.now() - t0, hinweise: r.hinweise ?? [], ok });
    process.stdout.write(ok ? "·" : "✗");
  }
}
console.log();
const falsch = results.filter((r) => !r.ok);
const fehlalarm = results.filter((r) => r.erwartet === false && r.hinweise.length);
const verpasst = results.filter((r) => r.erwartet === true && !r.hinweise.length);
const avg = Math.round(results.reduce((s, r) => s + r.ms, 0) / results.length);
const cost = (tokensIn * 2 + tokensOut * 10 + cacheWrite * 2.5 + cacheRead * 0.1) / 1e6;
console.log(`${results.length} Prüfungen, ${falsch.length} falsch (${fehlalarm.length} Fehlalarme, ${verpasst.length} verpasst), Ø ${avg} ms`);
console.log(`Kosten: ${cost.toFixed(4)} USD, pro Prüfung ${(cost / results.length).toFixed(5)} USD`);
for (const r of results.filter((x) => x.hinweise.length || !x.ok)) {
  console.log(`${r.ok ? " " : "✗"} ${r.fall}: ${r.hinweise.map((h) => `«${h.zitat}» → ${h.stattdessen} (${h.warum})`).join(" | ") || "kein Hinweis"}`);
}
const file = path.join(here, `ergebnisse-regelcheck-${Date.now()}.json`);
writeFileSync(file, JSON.stringify({ datum: new Date().toISOString(), cost, results }, null, 2));
console.log(`Alle Ergebnisse: ${file}`);

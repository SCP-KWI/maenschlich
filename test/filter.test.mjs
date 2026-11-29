// Wortfilter, Auswertung und Tippzeit (ohne API).
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DB_DATEI = ":memory:";
const { isOffensive, cleanMessage } = await import("../server/filter.js");
const { topWords } = await import("../server/auswertung.js");
const { bubblePlan, splitBubbles } = await import("../server/tippen.js");
const { toMessages, tidy, systemFor } = await import("../server/bot.js");
const { composePrompt, cleanFields } = await import("../server/prompt.js");

test("Wortfilter blockiert grobe Beleidigungen, auch verändert geschrieben", () => {
  for (const t of [
    "du arschloch", "Hurensohn!!!", "F1CK DICH", "fick dich", "h u r e n s o h n", "du bisch e huso",
    "WICHSER", "missgeburt", "sieg heil", "s c h l a m p e", "fiiiick dich", "du spast", "bring dich um",
  ]) {
    assert.equal(isOffensive(t), true, t);
  }
});

test("Wortfilter lässt normale Nachrichten durch (auch CH-Verstärker)", () => {
  for (const t of [
    "huere geil", "Schick ich dir später", "Transeuropa-Express", "ich hab Spastik in Bio gelernt",
    "bist du ein Bot?", "Hallo! Wie gehts?", "1:0 für uns", "ich bin 17", "Mongolei ist gross",
    "Kurtz", "ich bin am Gymi", "Grüessech", "noch zwei Minuten", "Niger liegt in Afrika", "Pisa",
  ]) {
    assert.equal(isOffensive(t), false, t);
  }
});

test("Nachrichten werden bereinigt und gekürzt", () => {
  assert.equal(cleanMessage("  hallo\u0007  ", 200), "hallo");
  assert.equal(cleanMessage("a".repeat(300), 200).length, 200);
  assert.equal(cleanMessage("a\n\n\n\nb", 200), "a\n\nb");
});

test("Häufige Wörter ohne Füllwörter", () => {
  const top = topWords([
    "zu perfekte Rechtschreibung", "Rechtschreibung zu gut", "antwortet zu schnell", "zu schnell und perfekte Sätze",
  ]);
  assert.deepEqual(top.slice(0, 3).map((w) => w.wort).sort(), ["perfekte", "rechtschreibung", "schnell"]);
  assert.ok(!top.some((w) => w.wort === "zu" || w.wort === "und"));
});

test("Tippzeit wächst mit der Länge, die API-Zeit zählt mit", () => {
  const rng = () => 0.5;
  const kurz = bubblePlan("ja", "hey", 0, rng)[0];
  const lang = bubblePlan("a".repeat(120), "hey", 0, rng)[0];
  assert.ok(lang.typeMs > kurz.typeMs * 3);
  const langsameApi = bubblePlan("a".repeat(60), "hey", 20_000, rng)[0];
  assert.equal(langsameApi.pauseMs, 0);
  assert.ok(langsameApi.typeMs <= 1000);
  assert.deepEqual(splitBubbles("a\nb\nc\nd"), ["a", "b", "c d"]);
});

test("Verlauf für das Modell: Rollen zusammengefasst, beginnt mit user", () => {
  const m = toMessages([
    { von: "f", text: "hey" }, { von: "f", text: "wer bist du" }, { von: "g", text: "lea" },
  ]);
  assert.deepEqual(m, [{ role: "user", content: "hey\nwer bist du" }, { role: "assistant", content: "lea" }]);
  // Hat der Bot angefangen, steht der Eröffnungs-Hinweis davor (statt die Nachricht zu verlieren).
  const o = toMessages([{ von: "g", text: "hoi" }, { von: "f", text: "hey" }]);
  assert.equal(o[0].role, "user");
  assert.deepEqual(o.slice(1), [{ role: "assistant", content: "hoi" }, { role: "user", content: "hey" }]);
  assert.equal(toMessages([]).length, 1);
  assert.equal(tidy("**Antwort:** Grüss dich"), "Grüss dich");
  assert.equal(tidy("Strasse ß"), "Strasse ss");
});

test("System-Prompt: Rahmen vor dem Team-Prompt", () => {
  const p = composePrompt(cleanFields({ persona: "Lea, 17", ton: "klein", frei: "" }));
  assert.equal(p, "Persona:\nLea, 17\n\nTon:\nklein");
  const s = systemFor(p);
  assert.ok(s.indexOf("Feste Regeln") < s.indexOf("Lea, 17"));
});

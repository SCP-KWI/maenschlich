// Einteilung der Takte: nie der eigene Bot, etwa halb-halb, alle in beiden Rollen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchTakt, pairsFor } from "../server/matching.js";

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function klasse(n) {
  // Zweierteams, bei ungerader Zahl ein Dreierteam
  const people = [];
  const teams = Math.floor(n / 2);
  for (let i = 0; i < n; i++) {
    people.push({
      id: `p${i}`, teamId: `t${Math.min(Math.floor(i / 2), teams - 1)}`,
      zeugeZahl: 0, fragerZahl: 0, menschGefragt: 0, partner: new Set(), bots: new Set(),
    });
  }
  return { people, bots: Array.from({ length: teams }, (_, i) => ({ teamId: `t${i}`, count: 0 })) };
}

/** Spielt viele Takte durch und führt die Zähler nach wie server/sitzung.js. */
function simulate(n, takte, botShare = 0.5, seed = 1) {
  const rng = seeded(seed);
  const { people, bots } = klasse(n);
  const byId = new Map(people.map((p) => [p.id, p]));
  const stats = { menschFragen: 0, botFragen: 0, eigenerBot: 0, wartend: 0, doppelt: 0, taktAnteile: [] };
  for (let t = 0; t < takte; t++) {
    const r = matchTakt(people, bots, { botShare, rng });
    const seen = new Set();
    const mark = (id) => {
      if (seen.has(id)) stats.doppelt += 1;
      seen.add(id);
    };
    for (const { frager, zeuge } of r.pairs) {
      mark(frager);
      mark(zeuge);
      const f = byId.get(frager);
      const z = byId.get(zeuge);
      f.fragerZahl += 1;
      f.menschGefragt += 1;
      z.zeugeZahl += 1;
      f.partner.add(z.id);
      z.partner.add(f.id);
    }
    for (const { frager, teamId } of r.botChats) {
      mark(frager);
      const f = byId.get(frager);
      if (f.teamId === teamId) stats.eigenerBot += 1;
      f.fragerZahl += 1;
      f.bots.add(teamId);
      bots.find((b) => b.teamId === teamId).count += 1;
    }
    for (const id of r.waiting) mark(id);
    stats.wartend += r.waiting.length;
    stats.menschFragen += r.pairs.length;
    stats.botFragen += r.botChats.length;
    stats.taktAnteile.push(r.pairs.length / (r.pairs.length + r.botChats.length));
    if (seen.size !== n) throw new Error(`Takt ${t}: ${seen.size} von ${n} eingeteilt`);
  }
  return { people, bots, stats };
}

test("Formel: bei b = 0.5 ein Drittel Paare", () => {
  assert.equal(pairsFor(24, 0.5, true), 8);
  assert.equal(pairsFor(25, 0.5, true), 8);
  assert.equal(pairsFor(16, 0.5, true), 5);
  assert.equal(pairsFor(28, 0.5, true), 9);
  assert.equal(pairsFor(1, 0.5, true), 0);
  assert.equal(pairsFor(7, 0.5, false), 3);
});

for (let n = 16; n <= 28; n++) {
  test(`Klasse mit ${n} SuS: nie eigener Bot, etwa halb-halb, alle in beiden Rollen`, () => {
    const { people, bots, stats } = simulate(n, 300, 0.5, n);
    assert.equal(stats.eigenerBot, 0, "nie mit dem eigenen Bot");
    assert.equal(stats.doppelt, 0, "niemand zweimal im selben Takt");
    assert.equal(stats.wartend, 0, "mit Bots muss niemand aussetzen");
    const anteil = stats.menschFragen / (stats.menschFragen + stats.botFragen);
    assert.ok(anteil > 0.44 && anteil < 0.56, `Menschenanteil ${anteil.toFixed(3)}`);
    for (const a of stats.taktAnteile) assert.ok(a >= 0.4 && a <= 0.6, `Takt-Anteil ${a}`);
    for (const p of people) {
      const eigen = p.menschGefragt / p.fragerZahl;
      assert.ok(eigen > 0.3 && eigen < 0.7, `${p.id}: ${eigen.toFixed(2)} Menschen`);
      assert.ok(p.zeugeZahl > 0 && p.fragerZahl > 0);
    }
    // Faire Verteilung der Bot-Gespräche
    const counts = bots.map((b) => b.count);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= Math.max(3, 0.25 * Math.max(...counts)), `Bots ${counts}`);
  });
}

test("Nach 3 Takten war jede Person schon einmal Zeug*in und einmal fragend (24 SuS)", () => {
  const { people } = simulate(24, 3, 0.5, 7);
  for (const p of people) {
    assert.ok(p.zeugeZahl >= 1, `${p.id} war nie Zeug*in`);
    assert.ok(p.fragerZahl >= 1, `${p.id} hat nie gefragt`);
  }
});

test("Ohne Bots: nur Paare, bei ungerader Zahl setzt eine Person aus", () => {
  const { people } = klasse(7);
  const r = matchTakt(people, [], { rng: seeded(3) });
  assert.equal(r.pairs.length, 3);
  assert.equal(r.botChats.length, 0);
  assert.equal(r.waiting.length, 1);
});

test("Ein einziger Bot: sein Team bekommt nur Menschen", () => {
  const people = [
    { id: "a", teamId: "t0", zeugeZahl: 0, fragerZahl: 0, menschGefragt: 0 },
    { id: "b", teamId: "t0", zeugeZahl: 0, fragerZahl: 0, menschGefragt: 0 },
    { id: "c", teamId: "t1", zeugeZahl: 0, fragerZahl: 0, menschGefragt: 0 },
    { id: "d", teamId: "t1", zeugeZahl: 0, fragerZahl: 0, menschGefragt: 0 },
    { id: "e", teamId: null, zeugeZahl: 0, fragerZahl: 0, menschGefragt: 0 },
  ];
  for (let s = 0; s < 50; s++) {
    const r = matchTakt(people, [{ teamId: "t0", count: 0 }], { rng: seeded(s) });
    for (const b of r.botChats) assert.notEqual(people.find((p) => p.id === b.frager).teamId, "t0");
    const imPaar = new Set(r.pairs.flatMap((p) => [p.frager, p.zeuge]));
    assert.ok(imPaar.has("a") && imPaar.has("b"), "Team t0 muss in Paaren sein");
  }
});

test("Eine Person allein bekommt einen Bot, zwei Personen chatten miteinander", () => {
  const { people, bots } = klasse(2);
  people[0].teamId = "x";
  const one = matchTakt([people[0]], bots, { rng: seeded(1) });
  assert.equal(one.botChats.length, 1);
  const two = matchTakt(people, bots, { rng: seeded(1) });
  assert.equal(two.pairs.length, 1);
});

test("Bot-Anteil zwei Drittel: weniger Menschen", () => {
  const { stats } = simulate(24, 100, 2 / 3, 5);
  const anteil = stats.menschFragen / (stats.menschFragen + stats.botFragen);
  assert.ok(anteil > 0.28 && anteil < 0.38, `Menschenanteil ${anteil.toFixed(3)}`);
});

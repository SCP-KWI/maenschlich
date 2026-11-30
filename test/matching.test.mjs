// Einteilung der Takte: alle raten, nie der eigene Bot, etwa halb-halb.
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
      gespraeche: 0, mitMensch: 0, partner: new Set(), bots: new Set(),
    });
  }
  return { people, bots: Array.from({ length: teams }, (_, i) => ({ teamId: `t${i}`, count: 0 })) };
}

/** Spielt viele Takte durch und führt die Zähler nach wie server/sitzung.js. */
function simulate(n, takte, botShare = 0.5, seed = 1) {
  const rng = seeded(seed);
  const { people, bots } = klasse(n);
  const byId = new Map(people.map((p) => [p.id, p]));
  const stats = { mitMensch: 0, mitBot: 0, eigenerBot: 0, wartend: 0, doppelt: 0, taktAnteile: [], botSpanne: 0 };
  for (let t = 0; t < takte; t++) {
    const r = matchTakt(people, bots, { botShare, rng });
    const seen = new Set();
    const mark = (id) => {
      if (seen.has(id)) stats.doppelt += 1;
      seen.add(id);
    };
    for (const { a, b } of r.pairs) {
      mark(a);
      mark(b);
      for (const [x, y] of [[a, b], [b, a]]) {
        const p = byId.get(x);
        p.gespraeche += 1;
        p.mitMensch += 1;
        p.partner.add(y);
      }
    }
    for (const { person, teamId } of r.botChats) {
      mark(person);
      const p = byId.get(person);
      if (p.teamId === teamId) stats.eigenerBot += 1;
      p.gespraeche += 1;
      p.bots.add(teamId);
      bots.find((b) => b.teamId === teamId).count += 1;
    }
    for (const id of r.waiting) mark(id);
    const counts = bots.map((b) => b.count);
    stats.botSpanne = Math.max(stats.botSpanne, Math.max(...counts) - Math.min(...counts));
    stats.wartend += r.waiting.length;
    // Aus Sicht der ratenden Personen: Jedes Paar sind zwei Urteile über einen Menschen.
    stats.mitMensch += 2 * r.pairs.length;
    stats.mitBot += r.botChats.length;
    stats.taktAnteile.push((2 * r.pairs.length) / (2 * r.pairs.length + r.botChats.length));
    if (seen.size !== n) throw new Error(`Takt ${t}: ${seen.size} von ${n} eingeteilt`);
  }
  return { people, bots, stats };
}

test("Formel: bei b = 0.5 ein Viertel Paare (die Hälfte der Klasse in Paaren)", () => {
  assert.equal(pairsFor(24, 0.5, true), 6);
  assert.equal(pairsFor(25, 0.5, true), 6);
  assert.equal(pairsFor(16, 0.5, true), 4);
  assert.equal(pairsFor(28, 0.5, true), 7);
  assert.equal(pairsFor(1, 0.5, true), 0);
  assert.equal(pairsFor(7, 0.5, false), 3);
});

for (let n = 16; n <= 28; n++) {
  test(`Klasse mit ${n} SuS: alle raten, nie eigener Bot, etwa halb-halb`, () => {
    const { people, bots, stats } = simulate(n, 300, 0.5, n);
    assert.equal(stats.eigenerBot, 0, "nie mit dem eigenen Bot");
    assert.equal(stats.doppelt, 0, "niemand zweimal im selben Takt");
    assert.equal(stats.wartend, 0, "mit Bots muss niemand aussetzen");
    const anteil = stats.mitMensch / (stats.mitMensch + stats.mitBot);
    assert.ok(anteil > 0.44 && anteil < 0.56, `Menschenanteil ${anteil.toFixed(3)}`);
    for (const a of stats.taktAnteile) assert.ok(a >= 0.4 && a <= 0.6, `Takt-Anteil ${a}`);
    for (const p of people) {
      assert.equal(p.gespraeche, 300, `${p.id} war nicht in jedem Takt dabei`);
      const eigen = p.mitMensch / p.gespraeche;
      assert.ok(eigen > 0.35 && eigen < 0.65, `${p.id}: ${eigen.toFixed(2)} Menschen`);
    }
    assert.ok(stats.botSpanne <= 1, `Bots nach einem Takt um ${stats.botSpanne} auseinander`);
  });
}

test("Nach 2 Takten hatte jede Person einmal einen Menschen und einmal einen Bot (24 SuS)", () => {
  const { people } = simulate(24, 2, 0.5, 7);
  for (const p of people) {
    assert.equal(p.mitMensch, 1, `${p.id}: ${p.mitMensch}× Mensch`);
    assert.equal(p.gespraeche, 2);
  }
});

test("Bots ausgeglichen: nach jedem Takt höchstens ein Gespräch Unterschied (24 SuS, 4 Takte)", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { stats } = simulate(24, 4, 0.5, seed);
    assert.ok(stats.botSpanne <= 1, `Seed ${seed}: Spanne ${stats.botSpanne}`);
  }
});

test("Ein Bot, der später dazukommt, holt auf", () => {
  const { people, bots } = klasse(24);
  for (const b of bots) b.count = 3;
  bots[5].count = 0;
  const r = matchTakt(people, bots, { botShare: 0.5, rng: seeded(4) });
  const fuer5 = r.botChats.filter((c) => c.teamId === "t5").length;
  assert.ok(fuer5 >= 3, `Bot t5 bekommt nur ${fuer5} Gespräche`);
  for (const c of r.botChats) bots.find((b) => b.teamId === c.teamId).count += 1;
  const counts = bots.map((b) => b.count);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `Bots ${counts}`);
});

test("Ohne Bots: nur Paare, bei ungerader Zahl setzt eine Person aus", () => {
  const { people } = klasse(7);
  const r = matchTakt(people, [], { rng: seeded(3) });
  assert.equal(r.pairs.length, 3);
  assert.equal(r.botChats.length, 0);
  assert.equal(r.waiting.length, 1);
});

test("Ein einziger Bot: sein Team bekommt nur Menschen", () => {
  const mk = (id, teamId) => ({ id, teamId, gespraeche: 0, mitMensch: 0 });
  const people = [mk("a", "t0"), mk("b", "t0"), mk("c", "t1"), mk("d", "t1"), mk("e", null)];
  for (let s = 0; s < 50; s++) {
    const r = matchTakt(people, [{ teamId: "t0", count: 0 }], { rng: seeded(s) });
    for (const b of r.botChats) assert.notEqual(people.find((p) => p.id === b.person).teamId, "t0");
    const imPaar = new Set(r.pairs.flatMap((p) => [p.a, p.b]));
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
  const anteil = stats.mitMensch / (stats.mitMensch + stats.mitBot);
  assert.ok(anteil > 0.28 && anteil < 0.38, `Menschenanteil ${anteil.toFixed(3)}`);
});

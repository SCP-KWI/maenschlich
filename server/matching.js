// Teilt für einen Takt alle Anwesenden ein. Reine Funktion, damit sie sich gut testen lässt.
//
// Alle chatten und alle raten («Mensch oder Bot?»). Ein Gespräch ist entweder ein Paar aus
// zwei Menschen (beide raten) oder ein Mensch mit einem Bot (der Mensch rät).
// Bei N Personen und Bot-Anteil b (Anteil der Gespräche, in denen das Gegenüber ein Bot ist,
// aus Sicht der ratenden Person) gibt es H Mensch-Paare und B Bot-Gespräche:
// N = 2H + B und B / N = b, also H = (1 − b) · N / 2. Bei b = ½ ist H = N / 4: Die Hälfte
// der Klasse chattet in Paaren, die andere Hälfte mit Bots.

/**
 * @typedef {object} Person
 * @property {string} id
 * @property {string|null} teamId
 * @property {number} gespraeche     wie viele Gespräche schon (in dieser Sitzung)
 * @property {number} mitMensch      davon mit einem Menschen
 * @property {Set<string>} [partner] Personen, mit denen schon gechattet wurde
 * @property {Set<string>} [bots]    Teams, mit deren Bot schon gechattet wurde
 *
 * @typedef {object} Bot
 * @property {string} teamId
 * @property {number} count          bisherige Gespräche des Bots in der Sitzung (für den Ausgleich)
 */

function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Anzahl Mensch-Paare für n Personen. */
export function pairsFor(n, botShare, hasBots) {
  if (n < 2) return 0;
  if (!hasBots) return Math.floor(n / 2);
  const b = Math.min(0.9, Math.max(0.1, botShare));
  return Math.min(Math.floor(n / 2), Math.round(((1 - b) * n) / 2));
}

/**
 * @param {Person[]} people
 * @param {Bot[]} bots
 * @param {{botShare?: number, rng?: () => number}} [opts]
 * @returns {{pairs: {a: string, b: string}[], botChats: {person: string, teamId: string}[], waiting: string[]}}
 */
export function matchTakt(people, bots, opts = {}) {
  const rng = opts.rng ?? Math.random;
  const botShare = opts.botShare ?? 0.5;
  const result = { pairs: [], botChats: [], waiting: [] };
  if (people.length === 0) return result;

  const canBot = (p) => bots.some((b) => b.teamId !== p.teamId);
  const pool = shuffle(people, rng);
  const cannot = pool.filter((p) => !canBot(p)).length;

  let h = pairsFor(pool.length, botShare, bots.length > 0);
  // Wer keinen fremden Bot bekommen kann, muss in ein Mensch-Paar.
  h = Math.min(Math.floor(pool.length / 2), Math.max(h, Math.ceil(cannot / 2)));

  // 1) Wer kommt in ein Mensch-Paar? Zuerst wer keinen Bot haben kann, dann wer bisher am
  //    wenigsten Menschen hatte (Anteil), damit alle auf Dauer etwa halb-halb bekommen.
  const ratio = (p) => (p.gespraeche ? p.mitMensch / p.gespraeche : 0.5);
  const sorted = [...pool].sort((a, b) => Number(canBot(a)) - Number(canBot(b)) || ratio(a) - ratio(b));
  const paired = sorted.slice(0, 2 * h);
  const rest = sorted.slice(2 * h);

  // 2) Paare bilden: möglichst nicht im selben Team und nicht zweimal dieselben.
  const open = shuffle(paired, rng);
  while (open.length >= 2) {
    const a = open.shift();
    let best = 0;
    let bestCost = Infinity;
    open.forEach((b, i) => {
      const cost =
        (a.teamId && a.teamId === b.teamId ? 10 : 0) +
        (a.partner?.has(b.id) || b.partner?.has(a.id) ? 3 : 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = i;
      }
    });
    const [b] = open.splice(best, 1);
    result.pairs.push({ a: a.id, b: b.id });
  }
  for (const p of open) result.waiting.push(p.id);

  // 3) Bots verteilen, so gleichmässig wie möglich: Immer bekommt der Bot mit den wenigsten
  //    Gesprächen (bisher in der Sitzung plus in diesem Takt) die nächste Person. Nie der
  //    eigene Bot. Unter den möglichen Personen zuerst eine, die diesen Bot noch nicht hatte,
  //    dann eine, deren eigener Bot wenig Gespräche hat (sonst bleibt am Schluss womöglich
  //    nur ein Team übrig, das ausgerechnet den Bot mit den wenigsten Gesprächen nicht darf).
  const load = new Map(bots.map((b) => [b.teamId, b.count]));
  const order = shuffle(bots, rng).map((b) => b.teamId);
  const ownLoad = (p) => load.get(p.teamId) ?? Infinity;
  let left = shuffle(rest, rng);
  const give = (p, teamId) => {
    load.set(teamId, load.get(teamId) + 1);
    result.botChats.push({ person: p.id, teamId });
    left = left.filter((q) => q !== p);
  };
  while (left.length > 0) {
    const ranked = [...order].sort((x, y) => load.get(x) - load.get(y));
    const low = ranked[0];
    // Dürfen alle Übrigen den Bot mit den wenigsten Gesprächen nicht (eigenes Team), tauschen:
    // Eine schon eingeteilte Person bekommt diesen Bot, eine übrige Person deren bisherigen.
    if (left.every((p) => p.teamId === low)) {
      const p = left[0];
      const swap = result.botChats.find(
        (c) => c.teamId !== p.teamId && people.find((q) => q.id === c.person)?.teamId !== low,
      );
      if (swap) {
        const old = swap.teamId;
        swap.teamId = low;
        load.set(low, load.get(low) + 1);
        load.set(old, load.get(old) - 1);
        give(p, old);
        continue;
      }
    }
    let placed = false;
    for (const teamId of ranked) {
      const takers = left.filter((p) => p.teamId !== teamId);
      if (takers.length === 0) continue;
      takers.sort(
        (a, b) =>
          Number(a.bots?.has(teamId) ?? false) - Number(b.bots?.has(teamId) ?? false) ||
          ownLoad(a) - ownLoad(b),
      );
      give(takers[0], teamId);
      placed = true;
      break;
    }
    if (!placed) {
      for (const p of left) result.waiting.push(p.id);
      break;
    }
  }
  return result;
}

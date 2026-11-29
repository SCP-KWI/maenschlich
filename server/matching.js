// Teilt für einen Takt alle Anwesenden ein. Reine Funktion, damit sie sich gut testen lässt.
//
// Bei N Personen und Bot-Anteil b (Anteil der Fragenden, die mit einem Bot chatten) gibt es
// H Paare Mensch–Mensch und B Gespräche mit Bots: N = 2H + B und B / (H + B) = b.
// Daraus folgt H = (1 − b) · N / (2 − b). Bei b = 0.5 ist H = N / 3: Ein Drittel ist Zeug*in,
// zwei Drittel fragen, davon die Hälfte einen Menschen.

/**
 * @typedef {object} Person
 * @property {string} id
 * @property {string|null} teamId
 * @property {number} zeugeZahl      wie oft schon Zeug*in in dieser Sitzung
 * @property {number} fragerZahl     wie oft schon fragend
 * @property {number} menschGefragt  wie oft fragend mit einem Menschen
 * @property {Set<string>} [partner] Personen, mit denen schon gechattet wurde
 * @property {Set<string>} [bots]    Teams, deren Bot schon befragt wurde
 *
 * @typedef {object} Bot
 * @property {string} teamId
 * @property {number} count          Gespräche der aktuellen Version (für eine faire Verteilung)
 */

function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function pairsFor(n, botShare, hasBots) {
  if (n < 2) return 0;
  if (!hasBots) return Math.floor(n / 2);
  const b = Math.min(0.9, Math.max(0.1, botShare));
  return Math.min(Math.floor(n / 2), Math.round(((1 - b) * n) / (2 - b)));
}

/**
 * @param {Person[]} people
 * @param {Bot[]} bots
 * @param {{botShare?: number, rng?: () => number}} [opts]
 * @returns {{pairs: {frager: string, zeuge: string}[], botChats: {frager: string, teamId: string}[], waiting: string[]}}
 */
export function matchTakt(people, bots, opts = {}) {
  const rng = opts.rng ?? Math.random;
  const botShare = opts.botShare ?? 0.5;
  const result = { pairs: [], botChats: [], waiting: [] };
  if (people.length === 0) return result;

  const canBot = (p) => bots.some((b) => b.teamId !== p.teamId);
  const pool = shuffle(people, rng);
  const cannot = pool.filter((p) => !canBot(p));

  let h = pairsFor(pool.length, botShare, bots.length > 0);
  // Wer keinen fremden Bot bekommen kann, muss in ein Mensch-Paar.
  h = Math.min(Math.floor(pool.length / 2), Math.max(h, Math.ceil(cannot.length / 2)));

  // 1) Zeug*innen: zuerst so viele «ohne Bot» wie nötig, dann wer am seltensten Zeug*in war.
  const byWitnessNeed = (a, b) => a.zeugeZahl - b.zeugeZahl || b.fragerZahl - a.fragerZahl;
  const forced = [...cannot].sort(byWitnessNeed).slice(0, Math.max(0, cannot.length - h));
  const witnesses = [...forced];
  for (const p of [...pool].sort(byWitnessNeed)) {
    if (witnesses.length >= h) break;
    if (!witnesses.includes(p)) witnesses.push(p);
  }
  const rest = pool.filter((p) => !witnesses.includes(p));

  // 2) Fragende mit Mensch: zuerst wer keinen Bot haben kann, dann wer bisher am wenigsten
  //    Menschen hatte (Anteil), damit alle ungefähr halb-halb bekommen.
  const humanRatio = (p) => (p.fragerZahl === 0 ? 0.5 : p.menschGefragt / p.fragerZahl);
  const humanQ = [...rest]
    .sort((a, b) => Number(canBot(a)) - Number(canBot(b)) || humanRatio(a) - humanRatio(b))
    .slice(0, witnesses.length);
  const botQ = rest.filter((p) => !humanQ.includes(p));

  // 3) Paare bilden: möglichst nicht im selben Team und nicht zweimal dieselben.
  const open = [...humanQ];
  for (const w of shuffle(witnesses, rng)) {
    let best = 0;
    let bestCost = Infinity;
    open.forEach((q, i) => {
      const cost =
        (q.teamId && q.teamId === w.teamId ? 10 : 0) +
        (q.partner?.has(w.id) || w.partner?.has(q.id) ? 3 : 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = i;
      }
    });
    const [q] = open.splice(best, 1);
    if (q) result.pairs.push({ frager: q.id, zeuge: w.id });
    else result.waiting.push(w.id);
  }

  // 4) Bots verteilen: nie der eigene, möglichst ein noch nicht befragter, sonst der mit den
  //    wenigsten Gesprächen.
  const load = new Map(bots.map((b) => [b.teamId, b.count]));
  for (const p of botQ) {
    const options = shuffle(
      bots.filter((b) => b.teamId !== p.teamId),
      rng,
    ).sort(
      (a, b) =>
        Number(p.bots?.has(a.teamId) ?? false) - Number(p.bots?.has(b.teamId) ?? false) ||
        load.get(a.teamId) - load.get(b.teamId),
    );
    if (options.length === 0) {
      result.waiting.push(p.id);
      continue;
    }
    const pick = options[0].teamId;
    load.set(pick, load.get(pick) + 1);
    result.botChats.push({ frager: p.id, teamId: pick });
  }
  return result;
}

// Auswertung: Täuschungsquoten pro Team und Version, Klassenwerte, häufige Wörter.

import { store } from "./db.js";

const STOP = new Set(
  `aber alle allem allen aller alles als also am an ander andere anderen anders auch auf aus bei
  beim bin bis bist da dabei dadurch daher damit dann darum das dass dein deine dem den denn der
  des deshalb die dies diese diesem diesen dieser dieses doch dort du durch ein eine einem einen
  einer eines einfach er es etwas euch euer eure für gar gegen gewesen gibt hab habe haben hat
  hatte hatten hier hin hinter ich ihm ihn ihr ihre im immer in ins ist ja jede jedem jeden jeder
  jedes jetzt kam kann kaum kein keine keinem keinen keiner können konnte könnte man manche
  manchmal mehr mein meine mich mir mit muss musste nach nicht nichts noch nun nur ob oder ohne
  schon sehr sein seine seinem seinen sich sie sind so solche soll sollte sondern sonst über um
  und uns unser unter viel vom von vor war waren warum was weg weil welche wenn wer werden wie
  wieder will wir wird wirkte wirkt wo wurde würde zu zum zur zwar zwischen eher sicher mal halt
  eben gar total voll irgendwie ganz gut recht wenig weniger war hat hatte bot bots mensch
  menschen person antwort antworten antwortet hat's gibt's grad isch ned nöd und es d de`.split(/\s+/),
);

export function words(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .split(/[^a-zäöüéèà]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

export function topWords(texts, limit = 15) {
  const counts = new Map();
  for (const t of texts) {
    for (const w of new Set(words(t))) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"))
    .slice(0, limit)
    .map(([wort, anzahl]) => ({ wort, anzahl }));
}

// Ein Gespräch zählt, wenn es fertig ist und mindestens ein Urteil hat. Bei Bot-Gesprächen
// urteilt nur Person A (urteil), bei Mensch-Paaren beide (urteil, urteil_b).
const done = (c) => c.status === "fertig" && (c.urteil || c.urteil_b);
const doneBot = (c) => c.status === "fertig" && c.urteil;

/** Alle Urteile über Menschen (bei Mensch-Paaren bis zu zwei pro Gespräch). */
function humanVerdicts(convs) {
  const out = [];
  for (const c of convs.filter((x) => x.art === "mensch" && done(x))) {
    if (c.urteil) out.push({ urteil: c.urteil, begruendung: c.begruendung });
    if (c.urteil_b) out.push({ urteil: c.urteil_b, begruendung: c.begruendung_b });
  }
  return out;
}

/** Statistik eines Teams: pro Version x von y für Mensch gehalten, Begründungen, Verläufe. */
export function teamStats(teamId, { withTranscripts = true } = {}) {
  const versions = store.versionsOfTeam(teamId);
  const convs = store.convsOfTeam(teamId).filter(doneBot);
  const perVersion = versions.map((v) => {
    const own = convs.filter((c) => c.version_id === v.id);
    return {
      nr: v.nr,
      gespraeche: own.length,
      menschGehalten: own.filter((c) => c.urteil === "mensch").length,
    };
  });
  return {
    versionen: perVersion,
    total: { gespraeche: convs.length, menschGehalten: convs.filter((c) => c.urteil === "mensch").length },
    urteile: convs.map((c) => ({
      runde: c.runde,
      version: c.version_nr,
      urteil: c.urteil,
      sicher: Boolean(c.sicher),
      begruendung: c.begruendung,
    })),
    verlaeufe: withTranscripts
      ? convs.map((c) => ({
          id: c.id,
          runde: c.runde,
          version: c.version_nr,
          urteil: c.urteil,
          sicher: Boolean(c.sicher),
          begruendung: c.begruendung,
          nachrichten: store.msgs(c.id).map((m) => ({ von: m.von, text: m.text })),
        }))
      : [],
  };
}

/** Auswertung für den Beamer. Menschen erscheinen nur als Klassenwert, nie einzeln. */
export function sessionReport(sessionId) {
  const convs = store.convsOfSession(sessionId).filter(done);
  const teams = store.teamsOfSession(sessionId);
  const ranking = teams
    .map((t) => {
      const s = teamStats(t.id, { withTranscripts: false });
      return {
        team: t.name,
        gesperrt: Boolean(t.gesperrt),
        versionen: s.versionen.filter((v) => v.gespraeche > 0),
        gespraeche: s.total.gespraeche,
        menschGehalten: s.total.menschGehalten,
        quote: s.total.gespraeche ? s.total.menschGehalten / s.total.gespraeche : null,
      };
    })
    .filter((r) => r.gespraeche > 0)
    .sort((a, b) => b.quote - a.quote || b.gespraeche - a.gespraeche);

  const humans = humanVerdicts(convs);
  const bots = convs.filter((c) => c.art === "bot" && doneBot(c));
  const selected = store
    .convsOfSession(sessionId)
    .filter((c) => c.beamer && done(c))
    .map((c) => ({
      art: c.art,
      team: c.art === "bot" ? c.team_name : null,
      version: c.version_nr,
      urteile: [
        c.urteil ? { wer: "A", urteil: c.urteil, sicher: Boolean(c.sicher), begruendung: c.begruendung } : null,
        c.urteil_b ? { wer: "B", urteil: c.urteil_b, sicher: Boolean(c.sicher_b), begruendung: c.begruendung_b } : null,
      ].filter(Boolean),
      nachrichten: store.msgs(c.id).map((m) => ({ von: m.von, text: m.text })),
    }));

  return {
    ranking,
    menschen: { gespraeche: humans.length, fuerBotGehalten: humans.filter((v) => v.urteil === "bot").length },
    bots: { gespraeche: bots.length, fuerMenschGehalten: bots.filter((c) => c.urteil === "mensch").length },
    woerter: {
      botErkannt: topWords(bots.filter((c) => c.urteil === "bot").map((c) => c.begruendung)),
      menschFuerBot: topWords(humans.filter((v) => v.urteil === "bot").map((v) => v.begruendung)),
      botFuerMensch: topWords(bots.filter((c) => c.urteil === "mensch").map((c) => c.begruendung)),
    },
    gespraeche: selected,
  };
}

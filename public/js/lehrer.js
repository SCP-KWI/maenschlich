// Lehrpersonen-Ansicht: Sitzungen, Phasen, Live-Übersicht, Mitlesen, Sperren, Beamer.

import { $, el, zeige, api, speicher, mmss, datum, fehlerText } from "./gemeinsam.js";

const zustand = {
  code: speicher.sget("maenschlich.lehrer"),
  sitzung: null, // id
  daten: null,
  pollTimer: null,
  dlgTimer: null,
  beamer: null,
  beamerTeil: "rang",
};

const PHASE = { bauen: "Bauen", runde: "Runde", ueberarbeiten: "Überarbeiten", auswertung: "Auswertung", beendet: "Beendet" };
const headers = () => ({ "x-lehrercode": zustand.code });
const usd = (x) => `${x.toFixed(2)} USD`;

/** Ersetzt den Inhalt nur, wenn sich die Daten geändert haben (sonst gehen Klicks verloren). */
function setzen(node, daten, bauen) {
  const key = JSON.stringify(daten);
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  // replaceChildren schreibt null als Text «null»: leere Einträge weglassen.
  node.replaceChildren(...bauen().filter((x) => x != null && x !== false));
}
const prozent = (x, y) => (y ? Math.round((x / y) * 100) : 0);

/** «A: Bot (sicher) ✓ «zu perfekt»» – bei Mensch-Paaren zwei Urteile. */
function urteilText(g, mitGrund = true) {
  if (!g.urteile?.length) return "–";
  return g.urteile.map((u) => {
    const wer = g.art === "mensch" ? `${u.wer}: ` : "";
    const ok = u.urteil === g.art ? " ✓" : " ✗";
    return `${wer}${u.urteil === "bot" ? "Bot" : "Mensch"} (${u.sicher ? "sicher" : "eher"})${ok}${mitGrund ? ` «${u.begruendung}»` : ""}`;
  }).join(" · ");
}

// ---------- Anmelden ----------

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("#eingabe-lehrercode").value;
  const res = await api("/api/lehrer/login", { method: "POST", body: { code } });
  if (!res.ok) {
    $("#login-fehler").textContent = res.status === 429 ? "Zu viele Versuche. Bitte eine Minute warten." : "Dieser Code stimmt nicht.";
    $("#login-fehler").hidden = false;
    return;
  }
  zustand.code = code;
  speicher.sset("maenschlich.lehrer", code);
  liste();
});

$("#btn-abmelden").addEventListener("click", () => {
  speicher.sset("maenschlich.lehrer", null);
  zustand.code = null;
  stopPoll();
  $("#btn-abmelden").hidden = true;
  zeige("ansicht-login");
});

async function geschuetzt(res) {
  if (res.status === 401) {
    speicher.sset("maenschlich.lehrer", null);
    zeige("ansicht-login");
    return false;
  }
  return true;
}

// ---------- Liste ----------

async function liste() {
  stopPoll();
  document.body.classList.remove("beamer");
  const res = await api("/api/lehrer/sitzungen", { headers: headers() });
  if (!(await geschuetzt(res)) || !res.ok) return;
  $("#btn-abmelden").hidden = false;
  const { klassen, klassencodes, sitzungen } = res.data;
  $("#klassen").replaceChildren(
    ...klassen.map((k) => {
      const offen = sitzungen.find((s) => s.klasse === k && s.phase !== "beendet");
      return el("div", { class: "karte" },
        el("h2", {}, `Klasse ${k}`),
        el("p", {}, "Klassencode: ", el("span", { class: "code-anzeige" }, (klassencodes?.[k] ?? []).join(" oder ") || "–")),
        offen
          ? el("p", {}, el("span", { class: "badge an" }, PHASE[offen.phase]), ` ${offen.teams} Teams · seit ${datum(offen.erstellt)}`)
          : el("p", { class: "klein" }, "Keine offene Sitzung."),
        el("button", { type: "button", onclick: () => (offen ? oeffnen(offen.id) : eroeffnen(k)) },
          offen ? "Sitzung öffnen" : "Neue Sitzung eröffnen"));
    }),
  );
  $("#sitzungen").replaceChildren(
    el("thead", {}, el("tr", {}, ...["Klasse", "Eröffnet", "Phase", "Teams", "Kosten", "Gelöscht am", ""].map((h) => el("th", {}, h)))),
    el("tbody", {}, ...(sitzungen.length ? sitzungen.map((s) =>
      el("tr", {},
        el("td", {}, s.klasse), el("td", {}, datum(s.erstellt)),
        el("td", {}, PHASE[s.phase] + (s.runde ? ` (${s.runde} Runden)` : "")),
        el("td", { class: "zahl" }, s.teams), el("td", { class: "zahl" }, usd(s.kosten)),
        el("td", {}, datum(s.loeschenAb)),
        el("td", {}, el("button", { type: "button", class: "link", onclick: () => oeffnen(s.id) }, "öffnen"))))
      : [el("tr", {}, el("td", { colspan: "7", class: "klein" }, "Noch keine."))])),
  );
  zeige("ansicht-liste");
}

async function eroeffnen(klasse) {
  const res = await api("/api/lehrer/sitzung", { method: "POST", body: { klasse }, headers: headers() });
  if (res.ok) oeffnen(res.data.id);
}

// ---------- Sitzung ----------

function stopPoll() {
  clearTimeout(zustand.pollTimer);
  zustand.pollTimer = null;
}

async function oeffnen(id) {
  zustand.sitzung = id;
  history.replaceState(null, "", `/lehrer#${id}`);
  zeige("ansicht-sitzung");
  await laden();
}

async function laden() {
  stopPoll();
  const res = await api(`/api/lehrer/sitzung/${zustand.sitzung}`, { headers: headers() });
  if (!(await geschuetzt(res))) return;
  if (res.status === 404) return liste();
  if (res.ok) {
    zustand.daten = res.data;
    if (!$("#ansicht-sitzung").hidden) render();
  }
  zustand.pollTimer = setTimeout(laden, 2000);
}

$("#btn-zurueck").addEventListener("click", liste);

function render() {
  const { sitzung: s, live, teams, gespraeche } = zustand.daten;
  $("#s-titel").textContent = `Klasse ${s.klasse}`;
  setzen($("#s-code"), [s.klassencodes.join()], () => [
    "Klassencode: ", el("span", { class: "code-anzeige gross-code" }, s.klassencodes.join(" oder ") || "–"),
    el("span", { class: "klein" }, ` · Adresse: ${location.host}`),
  ]);
  document.title = `Lehrperson · ${s.klasse}`;

  // Phasen
  const runde = s.phase === "runde";
  const knopf = (label, phase, aktiv, extra = {}) =>
    el("button", { type: "button", "aria-current": aktiv ? "true" : "false", onclick: () => phaseSetzen(phase, extra), disabled: s.phase === "beendet" }, label);
  const botsBereit = teams.filter((t) => t.versionen.length && !t.gesperrt).length;
  setzen($("#phasen"), [s.phase, s.runde, botsBereit], () => [
    knopf("Bauen", "bauen", s.phase === "bauen"),
    runde
      ? knopf(`Runde ${s.runde} läuft`, "runde", true)
      : knopf(`▶ Runde ${s.runde + 1} starten`, "runde", false, { leer: botsBereit === 0 }),
    knopf("Überarbeiten", "ueberarbeiten", s.phase === "ueberarbeiten"),
    knopf("Auswertung", "auswertung", s.phase === "auswertung"),
    runde ? el("button", { type: "button", class: "gefahr", onclick: () => phaseSetzen("ueberarbeiten", { sofort: true }) }, "Runde sofort abbrechen") : null,
  ]);
  $("#phase-info").textContent = s.phase === "beendet"
    ? `Die Lektion ist beendet. Die Teams können bis ${datum(s.loeschenAb)} weiterarbeiten.`
    : live.rundeEndetNachTakt
      ? "Die Runde endet nach diesem Takt (Gespräch, Urteil und Auflösung laufen noch zu Ende)."
      : runde
        ? "Zum Beenden der Runde auf «Überarbeiten» oder «Auswertung» klicken. Der laufende Takt wird zu Ende gespielt."
        : `Phase: ${PHASE[s.phase]}.`;

  if (document.activeElement !== $("#set-dauer")) $("#set-dauer").value = String(s.chatSekunden);
  if (document.activeElement !== $("#set-anteil")) {
    const opt = [...$("#set-anteil").options].find((o) => Math.abs(Number(o.value) - s.botAnteil) < 0.01);
    if (opt) $("#set-anteil").value = opt.value;
  }
  $("#schaetzung").textContent = schaetzung(live.verbunden, botsBereit, s, zustand.daten.zeiten);

  // Kennzahlen
  const t = live.takt;
  const karte = (zahl, text) => el("div", { class: "karte" }, el("strong", {}, zahl), el("span", { class: "klein" }, text));
  $("#kennzahlen").replaceChildren(
    karte(live.verbunden, `SuS verbunden${live.ohneTeam ? ` (${live.ohneTeam} ohne Team)` : ""}`),
    karte(t ? `${t.nr} · ${mmss(t.msLeft)}` : live.startIn ? mmss(live.startIn) : "–",
      t ? { chat: "Takt: Chat", urteil: "Takt: Urteil", aufloesung: "Takt: Auflösung" }[t.phase] : live.startIn ? "bis zum ersten Gespräch" : "kein Takt"),
    karte(t ? `${t.gespraeche}` : "–", t ? `Gespräche, davon ${t.mitMensch} Mensch–Mensch` : "Gespräche im Takt"),
    karte(`${botsBereit} / ${teams.length}`, "Bots bereit / Teams"),
    karte(usd(s.kosten), `Kosten bisher (${s.aufrufe} Modellaufrufe)`),
  );

  // Teams
  setzen($("#teams"), teams, () => [
    el("thead", {}, el("tr", {}, ...["Team", "Version", "Regel-Check", "Gespräche", "für Mensch gehalten", "Prompt", "Bearbeitung", "Gesperrt"].map((h) => el("th", {}, h)))),
    el("tbody", {}, ...(teams.length ? teams.map((tm) =>
      el("tr", {},
        el("td", {}, tm.name),
        el("td", {}, tm.versionen.length ? `v${tm.versionen.at(-1).nr}` : el("span", { class: "badge stopp" }, "noch keine")),
        el("td", {}, regelBadge(tm.versionen.at(-1))),
        el("td", { class: "zahl" }, tm.gespraeche),
        el("td", { class: "zahl" }, tm.gespraeche ? `${tm.menschGehalten} (${prozent(tm.menschGehalten, tm.gespraeche)} %)` : "–"),
        el("td", {}, tm.versionen.length ? el("button", { type: "button", class: "link", onclick: () => promptZeigen(tm) }, "lesen") : "–"),
        el("td", {}, tm.bearbeitungFrei
          ? el("span", { class: "badge", title: "Das nächste Gerät des Teams kann die Bearbeitung übernehmen." }, "frei")
          : el("button", { type: "button", class: "link", onclick: () => freigeben(tm) }, "freigeben")),
        el("td", {}, el("input", { type: "checkbox", checked: tm.gesperrt, "aria-label": `Bot von ${tm.name} sperren`,
          onchange: (e) => sperren(tm.id, e.target.checked) }))))
      : [el("tr", {}, el("td", { colspan: "8", class: "klein" }, "Noch keine Teams."))])),
  ]);

  // Gespräche
  const nurLaufend = $("#nur-laufend").checked;
  const liste = gespraeche.filter((g) => !nurLaufend || g.status === "laeuft" || g.status === "urteil");
  const STATUS = { laeuft: "läuft", urteil: "Urteil", fertig: "fertig", abgebrochen: "abgebrochen" };
  setzen($("#gespraeche"), liste.slice(0, 120), () => [
    el("thead", {}, el("tr", {}, ...["R/T", "Gespräch", "Status", "Nachr.", "Urteil", "", "Beamer"].map((h) => el("th", {}, h)))),
    el("tbody", {}, ...(liste.length ? liste.slice(0, 120).map((g) =>
      el("tr", {},
        el("td", {}, `${g.runde}/${g.takt}`),
        el("td", {}, g.art === "bot" ? el("span", { class: "badge bot" }, `Mensch – Bot ${g.team} v${g.version}`) : el("span", { class: "badge" }, "Mensch – Mensch")),
        el("td", {}, STATUS[g.status]),
        el("td", { class: "zahl" }, g.anzahl),
        el("td", {}, urteilText(g)),
        el("td", {}, el("button", { type: "button", class: "link", onclick: () => gespraechZeigen(g.id) }, "lesen")),
        el("td", {}, g.status === "fertig" ? el("input", { type: "checkbox", checked: g.beamer, "aria-label": "für den Beamer auswählen",
          onchange: (e) => beamerWahl(g.id, e.target.checked) }) : "")))
      : [el("tr", {}, el("td", { colspan: "7", class: "klein" }, "Noch keine Gespräche."))])),
  ]);
}

$("#nur-laufend").addEventListener("change", render);

function schaetzung(verbunden, bots, s, zeiten) {
  const n = verbunden || 24;
  if (!bots) return `Noch kein Bot bereit: Dann chatten nur Menschen miteinander.`;
  const b = s.botAnteil;
  const h = Math.min(Math.floor(n / 2), Math.round(((1 - b) * n) / 2));
  const botChats = n - 2 * h;
  const taktSek = s.chatSekunden + zeiten.urteil + zeiten.aufloesung + 3;
  const takte = Math.max(1, Math.floor(480 / taktSek));
  const proBot = (botChats * takte) / bots;
  return `Bei ${n} SuS${verbunden ? "" : " (angenommen)"}: ${h} Mensch-Paare und ${botChats} Bot-Gespräche pro Takt, ` +
    `etwa ${takte} Takte in 8 Minuten, also ≈ ${proBot.toFixed(1)} Gespräche pro Bot und Runde.`;
}

async function phaseSetzen(phase, { sofort = false, leer = false } = {}) {
  const s = zustand.daten.sitzung;
  if (phase === s.phase && phase !== "runde") return;
  if (phase === "runde" && s.phase === "runde") return;
  if (phase === "runde" && leer && !confirm("Noch kein Team hat einen Prompt gespeichert. Trotzdem starten? Dann chatten nur Menschen.")) return;
  if (sofort && !confirm("Laufende Gespräche abbrechen? Sie zählen dann nicht.")) return;
  const res = await api("/api/lehrer/phase", { method: "POST", body: { sitzung: s.id, phase, sofort }, headers: headers() });
  if (!res.ok) alert(fehlerText(res.data));
  laden();
}

for (const id of ["#set-dauer", "#set-anteil"]) {
  $(id).addEventListener("change", async () => {
    await api("/api/lehrer/einstellungen", {
      method: "POST",
      body: { sitzung: zustand.sitzung, chatSekunden: Number($("#set-dauer").value), botAnteil: Number($("#set-anteil").value) },
      headers: headers(),
    });
    laden();
  });
}

async function sperren(team, gesperrt) {
  await api("/api/lehrer/sperren", { method: "POST", body: { team, gesperrt }, headers: headers() });
  laden();
}

async function freigeben(tm) {
  if (!confirm(`Bearbeitung von Team ${tm.name} freigeben? Das Gerät, das bisher bearbeitet hat, kann danach nicht mehr speichern. Das nächste Gerät des Teams, das «Auf diesem Gerät bearbeiten» wählt, übernimmt.`)) return;
  await api("/api/lehrer/freigeben", { method: "POST", body: { team: tm.id }, headers: headers() });
  laden();
}

async function beamerWahl(id, an) {
  await api("/api/lehrer/beamer", { method: "POST", body: { id, an }, headers: headers() });
  laden();
}

function regelBadge(v) {
  if (!v) return "–";
  const p = v.pruefung;
  if (!p) return el("span", { class: "badge" }, "läuft …");
  if (p.status !== "ok") return el("span", { class: "badge" }, "nicht möglich");
  return p.hinweise.length
    ? el("span", { class: "badge stopp", title: p.hinweise.map((h) => h.zitat).join(" · ") }, `⚠ ${p.hinweise.length} Hinweis${p.hinweise.length > 1 ? "e" : ""}`)
    : el("span", { class: "badge gut" }, "✓");
}

function promptZeigen(tm) {
  $("#dlgp-titel").textContent = `Team ${tm.name}`;
  $("#dlgp-inhalt").replaceChildren(
    ...[...tm.versionen].reverse().map((v) => el("div", {},
      el("h3", {}, `v${v.nr} `, regelBadge(v)),
      el("pre", { class: "vorschau" }, v.prompt),
      el("p", { class: "klein" }, `Tempo: ${v.tempo}`),
      v.pruefung?.hinweise?.length
        ? el("ul", { class: "liste klein" }, ...v.pruefung.hinweise.map((h) => el("li", {}, `«${h.zitat}» → ${h.stattdessen} (${h.warum})`)))
        : null)),
  );
  $("#dlg-prompt").showModal();
}
$("#dlgp-zu").addEventListener("click", () => $("#dlg-prompt").close());

async function gespraechZeigen(id) {
  clearTimeout(zustand.dlgTimer);
  const res = await api(`/api/lehrer/gespraech/${id}`, { headers: headers() });
  if (!res.ok) return;
  const g = res.data;
  const bot = g.art === "bot";
  $("#dlg-titel").textContent = bot ? `Bot von Team ${g.team}` : "Mensch – Mensch";
  $("#dlg-info").textContent = g.urteile.length ? `Urteil ${urteilText(g)}` : `Status: ${g.status}`;
  const v = $("#dlg-verlauf");
  v.replaceChildren(...(g.nachrichten.length ? g.nachrichten.map((m) =>
    el("div", { class: m.von === "f" ? "blase" : "blase ich" }, `${m.von === "f" ? "A" : bot ? "Bot" : "B"}: ${m.text}`))
    : [el("p", { class: "klein" }, "Noch keine Nachrichten.")]));
  v.scrollTop = v.scrollHeight;
  if (!$("#dlg-gespraech").open) $("#dlg-gespraech").showModal();
  if (g.status === "laeuft" || g.status === "urteil") zustand.dlgTimer = setTimeout(() => gespraechZeigen(id), 2000);
}
$("#dlg-zu").addEventListener("click", () => {
  clearTimeout(zustand.dlgTimer);
  $("#dlg-gespraech").close();
});
$("#dlg-gespraech").addEventListener("close", () => clearTimeout(zustand.dlgTimer));

$("#btn-beenden").addEventListener("click", async () => {
  if (!confirm("Lektion beenden? Alle Runden stoppen. Die Teams können mit ihrem Team-Code bis zum Löschtermin weiterarbeiten.")) return;
  await api("/api/lehrer/beenden", { method: "POST", body: { sitzung: zustand.sitzung }, headers: headers() });
  laden();
});

$("#btn-loeschen").addEventListener("click", async () => {
  const k = zustand.daten.sitzung.klasse;
  const eingabe = prompt(`Alle Daten dieser Sitzung endgültig löschen (Prompts, Gespräche, Urteile)? Das lässt sich nicht rückgängig machen.\n\nZum Bestätigen «${k}» eingeben:`);
  if (eingabe?.trim() !== k) return;
  stopPoll();
  await api("/api/lehrer/loeschen", { method: "POST", body: { sitzung: zustand.sitzung }, headers: headers() });
  history.replaceState(null, "", "/lehrer");
  liste();
});

// ---------- Beamer ----------

$("#btn-beamer").addEventListener("click", beamer);
$("#btn-beamer-neu").addEventListener("click", beamer);
$("#btn-beamer-zu").addEventListener("click", () => {
  document.body.classList.remove("beamer");
  $("#kopf").hidden = false;
  zeige("ansicht-sitzung");
  laden();
});

for (const tab of document.querySelectorAll("#beamer-tabs button")) {
  tab.addEventListener("click", () => {
    zustand.beamerTeil = tab.dataset.teil;
    renderBeamer();
  });
}

async function beamer() {
  stopPoll();
  const res = await api(`/api/lehrer/auswertung/${zustand.sitzung}`, { headers: headers() });
  if (!res.ok) return;
  zustand.beamer = res.data;
  document.body.classList.add("beamer");
  $("#kopf").hidden = true;
  zeige("ansicht-beamer");
  renderBeamer();
}

function balken(x, y, label) {
  const span = el("span");
  span.style.width = `${prozent(x, y)}%`;
  return el("div", { class: "quote" }, el("strong", {}, label), el("div", { class: "spur" }, span),
    el("span", { class: "wert" }, `${prozent(x, y)} %`));
}

function wolke(woerter, cls = "") {
  if (!woerter.length) return el("p", { class: "klein" }, "Noch keine Begründungen.");
  const max = woerter[0].anzahl;
  return el("div", { class: `wolke ${cls}` }, ...woerter.map((w) => {
    const s = el("span", { title: `${w.anzahl}×` }, w.wort);
    s.style.fontSize = `${1 + (w.anzahl / max) * 1.6}em`;
    return s;
  }));
}

function renderBeamer() {
  for (const t of document.querySelectorAll("#beamer-tabs button")) t.setAttribute("aria-selected", String(t.dataset.teil === zustand.beamerTeil));
  const d = zustand.beamer;
  const box = $("#beamer-inhalt");
  if (zustand.beamerTeil === "rang") {
    box.replaceChildren(
      el("h1", {}, "Welcher Bot hat am besten getäuscht?"),
      ...(d.ranking.length ? d.ranking.map((r, i) => el("div", {},
        balken(r.menschGehalten, r.gespraeche, `${i + 1}. ${r.team}`),
        el("p", { class: "klein" }, `${r.menschGehalten} von ${r.gespraeche} Gesprächen für Mensch gehalten · `,
          r.versionen.map((v) => `v${v.nr}: ${v.menschGehalten}/${v.gespraeche}`).join(" · "))))
        : [el("p", {}, "Noch keine Gespräche mit Bots.")]),
      el("div", { class: "spalten abstand-oben" },
        el("div", { class: "karte" }, el("p", {}, "Bots, die für Menschen gehalten wurden"),
          el("p", { class: "gross-zahl" }, `${prozent(d.bots.fuerMenschGehalten, d.bots.gespraeche)} %`),
          el("p", { class: "klein" }, `${d.bots.fuerMenschGehalten} von ${d.bots.gespraeche} Gesprächen`)),
        el("div", { class: "karte" }, el("p", {}, "Menschen, die für Bots gehalten wurden"),
          el("p", { class: "gross-zahl" }, `${prozent(d.menschen.fuerBotGehalten, d.menschen.gespraeche)} %`),
          el("p", { class: "klein" }, `${d.menschen.fuerBotGehalten} von ${d.menschen.gespraeche} Gesprächen (nur als Klassenwert)`))),
    );
  } else if (zustand.beamerTeil === "woerter") {
    box.replaceChildren(
      el("h1", {}, "Woran haben Sie es gemerkt?"),
      el("div", { class: "spalten" },
        el("div", { class: "karte" }, el("h2", {}, "Richtig erkannte Bots"), wolke(d.woerter.botErkannt, "bot")),
        el("div", { class: "karte" }, el("h2", {}, "Menschen, die für Bots gehalten wurden"), wolke(d.woerter.menschFuerBot))),
      el("div", { class: "karte abstand-oben" }, el("h2", {}, "Bots, die als Mensch durchgingen: warum?"), wolke(d.woerter.botFuerMensch, "bot")),
    );
  } else if (zustand.beamerTeil === "gespraeche") {
    box.replaceChildren(
      el("h1", {}, "Mensch oder Bot?"),
      ...(d.gespraeche.length ? d.gespraeche.map((g, i) => {
        const aufl = el("p", { class: "gross", hidden: true },
          g.art === "bot" ? `Rechts: 🤖 Bot von Team ${g.team} (v${g.version})` : "🙂 🙂 Zwei Menschen aus der Klasse");
        return el("div", { class: "karte abstand-oben" },
          el("h2", {}, `Gespräch ${i + 1}`),
          el("div", { class: "verlauf kurz" }, ...g.nachrichten.map((m) =>
            el("div", { class: m.von === "f" ? "blase" : "blase ich" }, m.text))),
          ...g.urteile.map((u) => el("p", {}, `${u.wer === "A" ? "Links" : "Rechts"} tippte: ${u.urteil === "bot" ? "Bot" : "Mensch"} (${u.sicher ? "sicher" : "eher"}) – «${u.begruendung}»`)),
          el("button", { type: "button", onclick: (e) => { aufl.hidden = false; e.target.hidden = true; } }, "Wer war es?"),
          aufl);
      }) : [el("p", {}, "Wählen Sie in der Gesprächsliste mit «Beamer» ein, zwei Gespräche aus.")]),
    );
  } else {
    box.replaceChildren(
      el("h1", {}, "Und ausserhalb des Spiels?"),
      el("div", { class: "karte" },
        el("p", {}, "Im Spiel wussten alle, dass Bots dabei sind, und erfuhren nach jedem Gespräch die Wahrheit. Ausserhalb des Unterrichts sieht das anders aus:"),
        el("ul", { class: "liste" },
          el("li", {}, "Anthropic verbietet in seinen Nutzungsrichtlinien, Menschen glauben zu lassen, sie sprächen mit einem Menschen. Chatbots müssen offenlegen, dass sie eine KI sind."),
          el("li", {}, "Die KI-Verordnung der EU (AI Act, Artikel 50) verlangt das ebenfalls: Wer mit einer KI interagiert, muss das erfahren."))),
      el("div", { class: "karte abstand-oben" },
        el("h2", {}, "Diskutieren Sie"),
        el("ul", { class: "liste" },
          el("li", {}, "Wo könnten Bots, die als Menschen durchgehen, Schaden anrichten? (Betrug, Fake-Profile, Meinungsmache, Liebesbetrug …)"),
          el("li", {}, "Woran erkennen Sie Bots im Alltag – und reicht das noch?"),
          el("li", {}, "Was hat Ihren Bot menschlich gemacht? Welcher der vier Teile des System-Prompts war am wichtigsten?"))),
    );
  }
}

// ---------- Los ----------

if (zustand.code) {
  const id = location.hash.slice(1);
  if (id) {
    $("#btn-abmelden").hidden = false;
    oeffnen(id);
  } else liste();
} else zeige("ansicht-login");

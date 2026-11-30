// Team-Seite: System-Prompt bauen, testen, Rückmeldung lesen, Coach, Übungsmodus.

import { $, el, zeige, api, speicher, countdown, datum, ChatAnzeige, abspielen, fehlerText, emojiKnopf } from "./gemeinsam.js";
import { FELDER, zusammensetzen } from "./vorlage.js";

const zustand = {
  code: null,
  team: null, // Antwort von /api/team
  dirty: false,
  geladenVersion: null,
  pollTimer: null,
  testLaeuft: false,
  testGen: 0, // zählt hoch, sobald ein neuer Testchat beginnt (alte Antworten verwerfen)
  testVersion: null,
  uebung: null, // { id, stop }
};

const PHASE = {
  bauen: "Bauen",
  runde: "Runde läuft",
  ueberarbeiten: "Überarbeiten",
  auswertung: "Auswertung",
  beendet: "Lektion beendet",
};

const schluesselKey = () => `maenschlich.schluessel.${zustand.code}`;
const headers = () => {
  const h = { "x-teamcode": zustand.code };
  const key = speicher.get(schluesselKey());
  if (key) h["x-teamschluessel"] = key;
  return h;
};

// ---------- Code ----------

function codeAusAdresse() {
  const h = decodeURIComponent(location.hash.slice(1)).trim().toUpperCase();
  return /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(h) ? h : null;
}

$("#form-teamcode").addEventListener("submit", async (e) => {
  e.preventDefault();
  await oeffnen($("#eingabe-teamcode").value.trim().toUpperCase(), true);
});

async function oeffnen(code, zeigeFehler) {
  zustand.code = code;
  const res = await api("/api/team", { headers: headers() });
  if (!res.ok) {
    if (zeigeFehler) {
      $("#teamcode-fehler").textContent = fehlerText(res.data);
      $("#teamcode-fehler").hidden = false;
    }
    zeige("ansicht-code");
    return;
  }
  zustand.code = res.data.code;
  history.replaceState(null, "", `/team#${res.data.code}`);
  speicher.set("maenschlich.team", { id: res.data.id, code: res.data.code, name: res.data.name, klasse: res.data.klasse });
  speicher.set("maenschlich.meinTeam", res.data.id);
  zustand.team = res.data;
  baueFelder();
  render(true);
  // Leerer Testchat auf der Seite = leerer Verlauf auf dem Server.
  api("/api/team/test/neu", { method: "POST", body: {}, headers: headers() });
  neuerTestchat(res.data.versionen.at(-1)?.nr);
  zeige("ansicht-team");
  poll();
}

function poll() {
  clearTimeout(zustand.pollTimer);
  zustand.pollTimer = setTimeout(async () => {
    if (document.visibilityState === "visible") {
      const res = await api("/api/team", { headers: headers() });
      if (res.ok) {
        const vorher = zustand.team;
        zustand.team = res.data;
        // Auf einem Lese-Gerät immer die neuste Version zeigen
        const neu = vorher.versionen.length !== res.data.versionen.length || vorher.darfBearbeiten !== res.data.darfBearbeiten;
        render(neu);
        if (neu) neuerTestchat(res.data.versionen.at(-1)?.nr);
      }
    }
    poll();
  }, 3000);
}

// ---------- Anzeige ----------

function render(editorNeu) {
  const t = zustand.team;
  document.title = `Team ${t.name}`;
  $("#team-titel").textContent = `Team ${t.name}`;
  $("#phase-badge").textContent = t.phase === "runde" ? `Runde ${t.runde} läuft` : (PHASE[t.phase] ?? t.phase);
  $("#team-info").replaceChildren(
    `Klasse ${t.klasse} · Team-Code `, el("strong", {}, t.code),
    " · Link für zu Hause: ", el("a", { href: `/team#${t.code}` }, `${location.host}/team#${t.code}`),
    ` · Die Daten werden spätestens am ${datum(t.loeschenAb)} gelöscht. Die Lehrperson kann Prompts und Gespräche lesen.`,
  );

  const runde = t.phase === "runde";
  const sperre = $("#sperre");
  rundenWechsel(t);
  if (runde) {
    if (!zustand.wechsel) sperre.replaceChildren("Die Runde läuft. Spielen Sie auf Ihrem eigenen Gerät auf der ", el("a", { href: "/" }, "Startseite"), " mit. Danach geht es hier weiter.");
  } else if (t.gesperrt) {
    sperre.textContent = "Ihr Bot wurde von der Lehrperson gesperrt. Er nimmt an keiner Runde teil. Sprechen Sie mit der Lehrperson.";
  } else if (t.phase === "beendet") {
    sperre.textContent = `Die Lektion ist beendet. Sie können hier bis ${datum(t.loeschenAb)} weiterarbeiten und üben.`;
  }
  sperre.hidden = !(runde || t.gesperrt || t.phase === "beendet");

  // Prompt ändern darf nur das Gerät mit dem Bearbeitungs-Schlüssel (sonst überschreiben sich
  // zwei Geräte gegenseitig). Andere Geräte sehen den Prompt und können testen.
  const lesen = !t.darfBearbeiten;
  for (const n of document.querySelectorAll("#form-prompt textarea")) {
    n.disabled = runde;
    n.readOnly = lesen;
  }
  for (const n of document.querySelectorAll("#form-prompt fieldset.tempo :is(select, input)")) n.disabled = runde || lesen;
  $("#btn-speichern").hidden = lesen;
  $("#form-prompt select").disabled = runde;
  bearbeitungHinweis(t);
  for (const n of document.querySelectorAll("#form-test textarea, #form-test button, #btn-coach, #btn-ueben")) n.disabled = runde;

  versionsAuswahl();
  regelcheckAnzeigen();
  if (editorNeu && !zustand.dirty) {
    const last = t.versionen.at(-1);
    ladeVersion(last);
  }
  const last = t.versionen.at(-1);
  $("#test-info").textContent = last
    ? `Sie testen Version v${last.nr}. Neue Änderungen zuerst speichern.`
    : "Speichern Sie zuerst eine Version, dann können Sie Ihren Bot hier testen.";
  renderStatistik();
}

function versionsAuswahl() {
  const sel = $("#version-wahl");
  const v = zustand.team.versionen;
  const wert = sel.value;
  sel.replaceChildren(...(v.length ? v.map((x) => el("option", { value: x.nr }, `v${x.nr}`)) : [el("option", { value: "" }, "neu")]));
  sel.value = zustand.geladenVersion ? String(zustand.geladenVersion) : wert;
}

$("#version-wahl").addEventListener("change", (e) => {
  const v = zustand.team.versionen.find((x) => String(x.nr) === e.target.value);
  if (!v) return;
  if (zustand.dirty && !confirm("Ungespeicherte Änderungen gehen verloren. Version laden?")) {
    e.target.value = String(zustand.geladenVersion ?? "");
    return;
  }
  ladeVersion(v);
});

// ---------- Bearbeitung: nur ein Gerät ----------

function bearbeitungHinweis(t) {
  const box = $("#bearbeitung");
  if (t.darfBearbeiten) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  if (t.bearbeitungFrei) {
    box.replaceChildren(
      el("p", {}, "Niemand bearbeitet den Prompt gerade. Wollen Sie das auf diesem Gerät tun?"),
      el("button", { type: "button", onclick: bearbeitungUebernehmen }, "Auf diesem Gerät bearbeiten"),
    );
  } else {
    box.replaceChildren(el("p", {},
      "Nur das Gerät, auf dem das Team gegründet wurde, kann den Prompt ändern. So überschreiben Sie sich nicht gegenseitig. ",
      "Hier sehen Sie die neuste Version und können sie im Testchat ausprobieren. Muss ein anderes Gerät übernehmen, gibt die Lehrperson die Bearbeitung frei."));
  }
}

async function bearbeitungUebernehmen() {
  const res = await api("/api/team/bearbeiten", { method: "POST", body: {}, headers: headers() });
  if (res.ok) speicher.set(schluesselKey(), res.data.schluessel);
  const r = await api("/api/team", { headers: headers() });
  if (r.ok) {
    zustand.team = r.data;
    render(true);
  }
}

// ---------- Rundenstart: zur Startseite wechseln ----------

/**
 * Startet eine Runde, zeigt die Seite einen Countdown und wechselt kurz vor dem ersten
 * Gespräch zur Startseite, damit niemand die erste Runde verpasst.
 */
function rundenWechsel(t) {
  if (t.phase !== "runde") {
    $("#sperre").classList.remove("start-warnung");
    zustand.wechsel?.stop();
    zustand.wechsel = null;
    zustand.hierBleiben = false;
    return;
  }
  if (zustand.wechsel || zustand.hierBleiben) return;
  const wechselIn = t.rundeStartIn > 6000 ? t.rundeStartIn - 3000 : 8000;
  const ende = Date.now() + wechselIn;
  const zeit = el("strong");
  const box = $("#sperre");
  box.classList.add("start-warnung");
  box.replaceChildren(
    el("p", { class: "gross-text" }, `Runde ${t.runde} startet!`),
    el("p", {}, "Jede Person spielt auf dem eigenen Gerät. Diese Seite wechselt in ", zeit, " zur Startseite."),
    el("div", { class: "zeile" },
      el("button", { type: "button", onclick: () => (location.href = "/") }, "Jetzt mitspielen"),
      el("button", { type: "button", class: "zweit", onclick: () => {
        zustand.hierBleiben = true;
        zustand.wechsel?.stop();
        box.classList.remove("start-warnung");
        render(false);
      } }, "Hier bleiben")),
  );
  box.hidden = false;
  const tick = () => {
    const left = ende - Date.now();
    zeit.textContent = `${Math.max(0, Math.ceil(left / 1000))} Sekunden`;
    if (left <= 0) location.href = "/";
  };
  tick();
  const timer = setInterval(tick, 250);
  zustand.wechsel = { stop: () => clearInterval(timer) };
}

// ---------- Editor ----------

function baueFelder() {
  const box = $("#felder");
  box.replaceChildren(
    ...FELDER.map((f) =>
      el("div", { class: "feld" },
        el("label", { for: `feld-${f.key}` }, f.label),
        el("p", { class: "klein", id: `hilfe-${f.key}` }, f.hilfe),
        el("textarea", { id: `feld-${f.key}`, rows: f.key === "frei" ? "2" : "3", "aria-describedby": `hilfe-${f.key}`,
                         placeholder: f.beispiel, maxlength: String(zustand.team?.maxPrompt ?? 3000) }),
      ),
    ),
  );
  for (const f of FELDER) $(`#feld-${f.key}`).addEventListener("input", () => {
    zustand.dirty = true;
    vorschau();
  });
  for (const id of ["#tempo-tippen", "#tempo-bedenken", "#tempo-abgelenkt"]) $(id).addEventListener("change", () => {
    zustand.dirty = true;
    vorschau();
  });
}

const TEMPO_STANDARD = { tippen: "normal", bedenken: "keine", abgelenkt: false };

function tempoLesen() {
  return { tippen: $("#tempo-tippen").value, bedenken: $("#tempo-bedenken").value, abgelenkt: $("#tempo-abgelenkt").checked };
}

function tempoSetzen(t = TEMPO_STANDARD) {
  $("#tempo-tippen").value = t.tippen;
  $("#tempo-bedenken").value = t.bedenken;
  $("#tempo-abgelenkt").checked = t.abgelenkt;
}

function felderLesen() {
  return Object.fromEntries(FELDER.map((f) => [f.key, $(`#feld-${f.key}`).value]));
}

function ladeVersion(v) {
  for (const f of FELDER) $(`#feld-${f.key}`).value = v?.felder?.[f.key] ?? "";
  tempoSetzen(v?.tempo);
  zustand.geladenVersion = v?.nr ?? null;
  zustand.dirty = false;
  if (v) $("#version-wahl").value = String(v.nr);
  vorschau();
  regelcheckAnzeigen();
}

// ---------- Regel-Check ----------

/** Zeigt, welche Teile der angezeigten Version der Bot wegen der festen Regeln nicht umsetzt. */
function regelcheckAnzeigen() {
  const box = $("#regelcheck");
  const v = zustand.team?.versionen.find((x) => x.nr === zustand.geladenVersion);
  if (!v) return box.replaceChildren();
  const p = v.pruefung;
  if (!p) {
    const frisch = Date.now() - v.erstellt < 40_000;
    box.replaceChildren(frisch ? el("p", { class: "klein" }, `Regel-Check für v${v.nr} läuft …`) : "");
    return;
  }
  if (p.status !== "ok") {
    box.replaceChildren(el("p", { class: "klein" }, `Regel-Check für v${v.nr} ist gerade nicht möglich.`));
    return;
  }
  if (!p.hinweise.length) {
    box.replaceChildren(el("div", { class: "hinweis gut-box" }, el("strong", {}, `✓ Regel-Check v${v.nr}: `), "Ihr Bot kann Ihre Beschreibung so umsetzen."));
    return;
  }
  box.replaceChildren(el("div", { class: "hinweis warn-box" },
    el("strong", {}, `⚠ Regel-Check v${v.nr}: Diese Teile setzt Ihr Bot nicht so um`),
    el("ul", { class: "liste" }, ...p.hinweise.map((h) => el("li", {},
      el("q", {}, h.zitat), " → ", h.stattdessen, " ", el("span", { class: "klein" }, `(${h.warum})`)))),
    el("p", { class: "klein" }, "Für alle Bots gelten feste Regeln, damit das Spiel fair und schulgerecht bleibt. Ändern Sie diese Stellen, damit sich Ihr Bot so verhält, wie Sie es wollen.")));
}

/** Nach dem Speichern kurz nachfragen, bis das Ergebnis da ist (höchstens 30 s). */
async function regelcheckAbwarten(nr) {
  const bis = Date.now() + 30_000;
  while (Date.now() < bis) {
    await new Promise((r) => setTimeout(r, 1500));
    const res = await api("/api/team", { headers: headers() });
    if (!res.ok) return;
    zustand.team = res.data;
    const v = res.data.versionen.find((x) => x.nr === nr);
    if (v?.pruefung || zustand.geladenVersion !== nr) break;
  }
  regelcheckAnzeigen();
}

function vorschau() {
  const text = zusammensetzen(felderLesen());
  $("#vorschau").textContent = text || "(noch leer)";
  const max = zustand.team?.maxPrompt ?? 3000;
  const z = $("#prompt-zeichen");
  z.textContent = `${text.length} / ${max}`;
  z.classList.toggle("fehler", text.length > max);
  $("#prompt-meldung").textContent = zustand.dirty ? "Ungespeicherte Änderungen." : "";
}

$("#form-prompt").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await api("/api/team/version", { method: "POST", body: { felder: felderLesen(), tempo: tempoLesen() }, headers: headers() });
  const m = $("#prompt-meldung");
  if (!res.ok) {
    m.textContent = fehlerText(res.data);
    if (res.data.error === "nur-lesen") {
      const r = await api("/api/team", { headers: headers() });
      if (r.ok) zustand.team = r.data;
      render(false);
    }
    return;
  }
  zustand.dirty = false;
  zustand.geladenVersion = res.data.nr;
  const r = await api("/api/team", { headers: headers() });
  if (r.ok) zustand.team = r.data;
  render(false);
  if (!res.data.unveraendert) {
    neuerTestchat(res.data.nr);
    regelcheckAbwarten(res.data.nr);
  }
  m.textContent = res.data.unveraendert
    ? `Keine Änderung, es bleibt bei v${res.data.nr}.`
    : `Gespeichert als v${res.data.nr}. Diese Version spielt in der nächsten Runde mit.`;
});

// ---------- Testchat ----------

const testChat = new ChatAnzeige($("#test-verlauf"), $("#test-tippt"));
emojiKnopf($("#eingabe-test"));

/** Leert den Testchat und zeigt, mit welcher Version der neue Chat läuft. */
function neuerTestchat(nr) {
  zustand.testGen += 1;
  zustand.testLaeuft = false;
  testChat.leeren();
  if (nr) testChat.add("system", `Neuer Testchat mit Version v${nr}`);
  zustand.testVersion = nr ?? null;
}

$("#btn-test-neu").addEventListener("click", async () => {
  await api("/api/team/test/neu", { method: "POST", body: {}, headers: headers() });
  neuerTestchat(zustand.team?.versionen.at(-1)?.nr);
});

chatEingabe($("#eingabe-test"), $("#form-test"), async (text) => {
  const f = $("#test-fehler");
  f.hidden = true;
  if (zustand.testLaeuft) return false;
  zustand.testLaeuft = true;
  const gen = zustand.testGen;
  const aktiv = () => zustand.testGen === gen;
  testChat.add("ich", text);
  const res = await api("/api/team/test", { method: "POST", body: { text }, headers: headers() });
  if (!aktiv()) return true; // inzwischen neue Version gespeichert: alte Antwort verwerfen
  if (!res.ok || res.data.blockiert) {
    f.textContent = res.data.blockiert ? "Diese Nachricht wurde nicht gesendet: Sie enthält ein beleidigendes Wort." : fehlerText(res.data);
    f.hidden = false;
  } else {
    // «Ohne Verzögerung»: Antwort sofort zeigen (nur im Testchat, im Spiel nie).
    const antworten = $("#test-sofort").checked
      ? res.data.antworten.map((a) => ({ ...a, pauseMs: 0, typeMs: 0 }))
      : res.data.antworten;
    await abspielen(testChat, antworten, aktiv);
  }
  if (aktiv()) zustand.testLaeuft = false;
  return true;
});

function chatEingabe(feld, form, senden) {
  feld.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = feld.value.trim();
    if (!text) return;
    feld.value = "";
    const ok = await senden(text);
    if (ok === false) feld.value = text;
  });
}

// ---------- Rückmeldung ----------

const prozent = (x, y) => (y ? Math.round((x / y) * 100) : 0);

function renderStatistik() {
  const s = zustand.team.statistik;
  const quoten = $("#quoten");
  if (!s) {
    quoten.replaceChildren(el("p", { class: "klein" }, "Während der Runde ist die Statistik ausgeblendet."));
    for (const id of ["#vergleich", "#begruendungen", "#verlaeufe"]) $(id).replaceChildren();
    return;
  }
  const mitDaten = s.versionen.filter((v) => v.gespraeche > 0);
  if (mitDaten.length === 0) {
    quoten.replaceChildren(el("p", { class: "klein" }, "Noch keine Gespräche aus einer Runde."));
  } else {
    quoten.replaceChildren(...mitDaten.map((v) => {
      const balken = el("span");
      balken.style.width = `${prozent(v.menschGehalten, v.gespraeche)}%`;
      return el("div", { class: "quote" },
        el("strong", {}, `v${v.nr}`),
        el("div", { class: "spur", role: "img", "aria-label": `${v.menschGehalten} von ${v.gespraeche}` }, balken),
        el("span", { class: "wert" }, `${v.menschGehalten} von ${v.gespraeche}`));
    }));
  }
  const vergleich = $("#vergleich");
  if (mitDaten.length >= 2) {
    const [a, b] = mitDaten.slice(-2);
    const pa = prozent(a.menschGehalten, a.gespraeche);
    const pb = prozent(b.menschGehalten, b.gespraeche);
    const satz = pb > pa ? "Die Überarbeitung hat etwas gebracht." : pb < pa ? "Die neue Version hat weniger überzeugt." : "Gleich wie vorher.";
    vergleich.replaceChildren(
      el("strong", {}, `v${a.nr} → v${b.nr}: ${pa} % → ${pb} %. ${satz}`),
      el("span", { class: "klein" }, " Bei so wenigen Gesprächen spielt der Zufall noch eine grosse Rolle."));
  } else vergleich.replaceChildren();

  const erkannt = s.urteile.filter((u) => u.urteil === "bot");
  const ueberzeugt = s.urteile.filter((u) => u.urteil === "mensch");
  const liste = (items) => items.length
    ? el("ul", { class: "liste" }, ...items.map((u) => el("li", {}, `«${u.begruendung}» `,
        el("span", { class: "klein" }, `(v${u.version}, ${u.sicher ? "sicher" : "eher"})`))))
    : el("p", { class: "klein" }, "Noch keine.");
  $("#begruendungen").replaceChildren(
    el("h3", {}, `Als Bot erkannt (${erkannt.length})`), liste(erkannt),
    el("h3", {}, `Für einen Menschen gehalten (${ueberzeugt.length})`), liste(ueberzeugt));

  const offen = new Set([...document.querySelectorAll("#verlaeufe details[open]")].map((d) => d.dataset.id));
  $("#verlaeufe").replaceChildren(
    ...(s.verlaeufe.length ? [...s.verlaeufe].reverse().map((c) =>
      el("details", { class: "verlauf-box", "data-id": c.id, open: offen.has(c.id) },
        el("summary", {}, `Runde ${c.runde} · v${c.version} · ${c.urteil === "mensch" ? "für Mensch gehalten" : "als Bot erkannt"} (${c.sicher ? "sicher" : "eher"})`),
        el("p", { class: "klein" }, `Begründung: «${c.begruendung}»`),
        el("div", { class: "verlauf kurz" },
          ...(c.nachrichten.length ? c.nachrichten.map((m) => el("div", { class: m.von === "g" ? "blase ich" : "blase" },
            m.von === "g" ? m.text : `Fragende*r: ${m.text}`)) : [el("p", { class: "klein" }, "Keine Nachrichten.")]))))
      : [el("p", { class: "klein" }, "Noch keine.")]));
}

$("#btn-coach").addEventListener("click", async () => {
  const box = $("#coach");
  const btn = $("#btn-coach");
  btn.disabled = true;
  box.replaceChildren(el("p", { class: "klein" }, "Der Coach liest Ihren Prompt und die Gespräche … (etwa 20 Sekunden)"));
  const res = await api("/api/team/coach", { method: "POST", body: {}, headers: headers() });
  btn.disabled = false;
  if (!res.ok) {
    box.replaceChildren(el("p", { class: "fehler" },
      res.data.error === "warten" ? `Bitte noch ${res.data.sekunden} Sekunden warten.` : fehlerText(res.data)));
    return;
  }
  box.replaceChildren(
    el("p", { class: "klein" }, `Zu Version v${res.data.version}:`),
    ...res.data.tipps.map((t, i) => el("div", { class: "tipp" },
      el("span", { class: "badge an" }, t.teil), " ", el("strong", {}, `${i + 1}. `), t.vorschlag,
      el("p", { class: "klein" }, t.beleg))));
});

// ---------- Übungsmodus ----------

const uebenChat = new ChatAnzeige($("#ueben-verlauf"), $("#ueben-tippt"));
emojiKnopf($("#eingabe-ueben"));

$("#btn-ueben").addEventListener("click", async () => {
  const f = $("#ueben-fehler");
  f.hidden = true;
  $("#ueben-ergebnis").hidden = true;
  const res = await api("/api/uebung/start", { method: "POST", body: {}, headers: headers() });
  if (!res.ok) {
    f.textContent = fehlerText(res.data);
    f.hidden = false;
    return;
  }
  zustand.uebung?.stop?.();
  uebenChat.leeren();
  uebenChat.add("system", "Ihr Gegenüber ist ein Bot aus Ihrer Klasse. Welches Team?");
  $("#ueben-chat").hidden = false;
  $("#ueben-uhr").hidden = false;
  $("#btn-ueben").disabled = true;
  const id = res.data.id;
  zustand.uebung = { id, stop: countdown($("#ueben-uhr"), res.data.msLeft, { onEnde: () => uebungEnde(id) }) };
});

chatEingabe($("#eingabe-ueben"), $("#form-ueben"), async (text) => {
  const u = zustand.uebung;
  if (!u) return false;
  uebenChat.add("ich", text);
  const res = await api("/api/uebung/nachricht", { method: "POST", body: { id: u.id, text }, headers: headers() });
  if (!res.ok || res.data.blockiert) {
    $("#ueben-fehler").textContent = res.data.blockiert ? "Diese Nachricht wurde nicht gesendet." : fehlerText(res.data);
    $("#ueben-fehler").hidden = false;
    return true;
  }
  await abspielen(uebenChat, res.data.antworten, () => zustand.uebung?.id === u.id);
  return true;
});

async function uebungEnde(id) {
  if (zustand.uebung?.id !== id) return;
  zustand.uebung = null;
  $("#ueben-chat").hidden = true;
  $("#ueben-uhr").hidden = true;
  $("#btn-ueben").disabled = zustand.team?.phase === "runde";
  const res = await api("/api/uebung/ende", { method: "POST", body: { id }, headers: headers() });
  const box = $("#ueben-ergebnis");
  box.textContent = res.ok ? `Das war der Bot von Team ${res.data.team} (v${res.data.version}). Hätten Sie ihn erkannt?` : "Übung beendet.";
  box.hidden = false;
}

// ---------- Tabs ----------

for (const tab of document.querySelectorAll('[role="tab"]')) {
  tab.addEventListener("click", () => {
    for (const t of document.querySelectorAll('[role="tab"]')) {
      const an = t === tab;
      t.setAttribute("aria-selected", String(an));
      $(`#${t.getAttribute("aria-controls")}`).hidden = !an;
    }
  });
}

window.addEventListener("beforeunload", (e) => {
  if (zustand.dirty) e.preventDefault();
});

// ---------- Los ----------

const start = codeAusAdresse() ?? speicher.get("maenschlich.team")?.code;
if (start) oeffnen(start, false);
else zeige("ansicht-code");
window.addEventListener("hashchange", () => {
  const c = codeAusAdresse();
  if (c && c !== zustand.code) oeffnen(c, true);
});

// Startseite der SuS: Klassencode, Wartezimmer (je nach Phase) und die Runde (WebSocket).

import { $, el, zeige, api, speicher, zufallsId, countdown, mmss, ChatAnzeige, fehlerText, emojiKnopf } from "./gemeinsam.js";

const KEY = { code: "maenschlich.code", pid: "maenschlich.pid", team: "maenschlich.team", meinTeam: "maenschlich.meinTeam" };

const zustand = {
  code: speicher.get(KEY.code),
  pid: speicher.get(KEY.pid) ?? zufallsId(),
  team: speicher.get(KEY.team), // { id, code, name, klasse } – Team, das auf diesem Gerät gebaut wird
  meinTeam: speicher.get(KEY.meinTeam), // Team-ID für die Runde
  sitzung: null,
  teams: [],
  klasse: null,
  ws: null,
  wsVersuche: 0,
  ersetzt: false,
  pollTimer: null,
  stopUhr: null,
};
speicher.set(KEY.pid, zustand.pid);

const chat = new ChatAnzeige($("#verlauf"), $("#tippt"));
emojiKnopf($("#eingabe-nachricht"));

// ---------- Start ----------

$("#form-code").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("#eingabe-code").value.trim().toUpperCase();
  const fehler = $("#code-fehler");
  fehler.hidden = true;
  const res = await api("/api/login", { method: "POST", body: { code } });
  if (!res.ok) {
    fehler.textContent = fehlerText(res.data);
    fehler.hidden = false;
    return;
  }
  zustand.code = code;
  speicher.set(KEY.code, code);
  lobby();
});

$("#btn-abmelden").addEventListener("click", () => {
  speicher.set(KEY.code, null);
  zustand.code = null;
  stopPoll();
  zeige("ansicht-start");
});

// ---------- Wartezimmer ----------

function stopPoll() {
  clearTimeout(zustand.pollTimer);
  zustand.pollTimer = null;
}

async function lobby() {
  stopPoll();
  const res = await api("/api/sitzung", { headers: { "x-klassencode": zustand.code } });
  if (res.status === 401) {
    speicher.set(KEY.code, null);
    return zeige("ansicht-start");
  }
  if (res.ok) {
    zustand.klasse = res.data.klasse;
    zustand.sitzung = res.data.sitzung;
    zustand.teams = res.data.teams ?? [];
    if (zustand.sitzung?.phase === "runde") return runde();
    // Nur neu zeichnen, wenn sich etwas geändert hat (sonst gehen Eingaben verloren).
    const key = JSON.stringify([zustand.klasse, zustand.sitzung, eigenesTeam()?.id ?? null]);
    if (key !== zustand.lobbyKey || $("#ansicht-lobby").hidden) {
      zustand.lobbyKey = key;
      renderLobby();
    }
  }
  zeige("ansicht-lobby");
  zustand.pollTimer = setTimeout(lobby, 3000);
}

function eigenesTeam() {
  const t = zustand.team;
  return t && zustand.teams.some((x) => x.id === t.id) ? t : null;
}

function renderLobby() {
  const box = $("#lobby");
  const s = zustand.sitzung;
  if (!s) {
    box.replaceChildren(
      el("div", { class: "karte aufloesung" },
        el("p", { class: "symbol", "aria-hidden": "true" }, "⏳"),
        el("p", { class: "gross" }, "Noch keine Sitzung offen"),
        el("p", { class: "klein" }, `Klasse ${zustand.klasse}. Warten Sie, bis die Lehrperson die Lektion startet. Die Seite aktualisiert sich selbst.`)),
    );
    return;
  }
  if (s.phase === "auswertung") {
    const t = eigenesTeam();
    box.replaceChildren(
      el("div", { class: "karte aufloesung" },
        el("p", { class: "symbol", "aria-hidden": "true" }, "📊"),
        el("p", { class: "gross" }, "Auswertung"),
        el("p", {}, "Schauen Sie nach vorne auf den Beamer."),
        t ? el("p", {}, el("a", { href: `/team#${t.code}` }, `Statistik von Team ${t.name} ansehen`)) : null),
    );
    return;
  }
  const titel = s.phase === "bauen" ? "Bot bauen" : "Bot überarbeiten";
  const t = eigenesTeam();
  const teile = [
    el("h1", {}, titel),
    el("p", { class: "lead" }, s.phase === "bauen"
      ? "Zu zweit an einem Gerät: Gründen Sie ein Team und schreiben Sie den System-Prompt für Ihren Bot."
      : "Lesen Sie die Rückmeldung zu Ihrem Bot und verbessern Sie den System-Prompt für die nächste Runde."),
  ];
  if (t) {
    teile.push(el("div", { class: "karte" },
      el("h2", {}, `Team ${t.name}`),
      el("p", {}, el("a", { href: `/team#${t.code}`, class: "knopf-link" }, "Zur Team-Seite →")),
      el("p", { class: "klein" }, `Team-Code: ${t.code}. Damit kann auch Ihre Partnerin oder Ihr Partner die Team-Seite öffnen.`)));
  } else {
    const fehler = el("p", { class: "fehler", role: "alert", hidden: true });
    const name = el("input", { id: "team-name", maxlength: "24", required: true, placeholder: "z. B. Pinguin" });
    const neu = el("form", { class: "karte formular", autocomplete: "off" },
      el("h2", {}, "Neues Team gründen"),
      el("label", { for: "team-name" }, "Teamname"),
      el("div", { class: "zeile" }, name, el("button", { type: "submit" }, "Gründen")),
      el("p", { class: "klein" }, "Keine echten Namen. Ein Gerät pro Team genügt."),
      fehler);
    neu.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await api("/api/team", { method: "POST", body: { name: name.value }, headers: { "x-klassencode": zustand.code } });
      if (!res.ok) {
        fehler.textContent = fehlerText(res.data);
        fehler.hidden = false;
        return;
      }
      // Der Bearbeitungs-Schlüssel bleibt auf diesem Gerät: Nur hier kann der Prompt geändert werden.
      speicher.set(`maenschlich.schluessel.${res.data.code}`, res.data.schluessel);
      zustand.team = { id: res.data.id, code: res.data.code, name: res.data.name, klasse: zustand.klasse };
      zustand.meinTeam = res.data.id;
      speicher.set(KEY.team, zustand.team);
      speicher.set(KEY.meinTeam, res.data.id);
      location.href = `/team#${res.data.code}`;
    });
    const codeFeld = el("input", { id: "team-code", class: "code-feld", maxlength: "9", required: true, placeholder: "ABCD-EFGH" });
    const fehler2 = el("p", { class: "fehler", role: "alert", hidden: true });
    const bestehend = el("form", { class: "karte formular", autocomplete: "off" },
      el("h2", {}, "Team gibt es schon?"),
      el("label", { for: "team-code" }, "Team-Code"),
      el("div", { class: "zeile" }, codeFeld, el("button", { type: "submit", class: "zweit" }, "Öffnen")),
      fehler2);
    bestehend.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = codeFeld.value.trim().toUpperCase();
      const res = await api("/api/team", { headers: { "x-teamcode": code } });
      if (!res.ok) {
        fehler2.textContent = fehlerText(res.data);
        fehler2.hidden = false;
        return;
      }
      zustand.meinTeam = res.data.id;
      speicher.set(KEY.meinTeam, res.data.id);
      location.href = `/team#${res.data.code}`;
    });
    teile.push(el("div", { class: "wahl" }, neu, bestehend));
  }
  box.replaceChildren(...teile);
}

// ---------- Runde ----------

function teamAuswahl() {
  const sel = $("#team-wahl");
  const optionen = [el("option", { value: "" }, "– kein Team –"),
    ...zustand.teams.map((t) => el("option", { value: t.id }, t.name))];
  sel.replaceChildren(...optionen);
  const id = zustand.meinTeam ?? zustand.team?.id ?? "";
  sel.value = zustand.teams.some((t) => t.id === id) ? id : "";
}

$("#team-wahl").addEventListener("change", (e) => {
  zustand.meinTeam = e.target.value || null;
  speicher.set(KEY.meinTeam, zustand.meinTeam);
  wsSend({ t: "team", teamId: zustand.meinTeam });
});

function runde() {
  stopPoll();
  $("#runde-titel").textContent = `Runde ${zustand.sitzung?.runde ?? ""}`;
  teamAuswahl();
  teil("runde-warten");
  warten("start", 5000);
  zeige("ansicht-runde");
  verbinden();
}

function teil(id) {
  for (const n of ["runde-warten", "runde-chat", "runde-urteil", "runde-ergebnis"]) $(`#${n}`).hidden = n !== id;
  zustand.stopUhr?.();
  zustand.stopUhr = null;
}

function verbinden() {
  if (zustand.ws && zustand.ws.readyState <= 1) return;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  zustand.ws = ws;
  ws.addEventListener("open", () => {
    zustand.wsVersuche = 0;
    ws.send(JSON.stringify({ t: "hallo", klassencode: zustand.code, pid: zustand.pid, teamId: $("#team-wahl").value || null }));
  });
  ws.addEventListener("message", (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    handle(msg);
  });
  ws.addEventListener("close", () => {
    if (zustand.ws !== ws) return;
    zustand.ws = null;
    if ($("#ansicht-runde").hidden || zustand.ersetzt) return;
    zustand.wsVersuche += 1;
    if (zustand.wsVersuche > 2) {
      teil("runde-warten");
      $("#warten-titel").textContent = "Verbindung unterbrochen";
      $("#warten-text").textContent = "Ich verbinde neu …";
    }
    setTimeout(() => {
      if (zustand.wsVersuche > 6) lobby(); // vielleicht ist die Runde vorbei
      else verbinden();
    }, Math.min(5000, 600 * zustand.wsVersuche));
  });
}

function wsSend(msg) {
  if (zustand.ws?.readyState === 1) zustand.ws.send(JSON.stringify(msg));
}

function verlassen() {
  const ws = zustand.ws;
  zustand.ws = null;
  try {
    ws?.close();
  } catch {
    /* egal */
  }
  teil("runde-warten");
  lobby();
}

const WARTEN = {
  start: ["Gleich geht es los", "Der Server teilt gerade alle ein."],
  naechster: ["Nächstes Gespräch gleich", "Sie sind im nächsten Gespräch dabei."],
  aussetzen: ["Diesmal setzen Sie aus", "Es geht nicht ganz auf. Im nächsten Gespräch sind Sie dabei."],
};

function warten(grund, msLeft) {
  teil("runde-warten");
  const [titel, text] = WARTEN[grund] ?? WARTEN.naechster;
  $("#warten-titel").textContent = titel;
  // Restzeit live herunterzählen (nicht nur beim Neuladen).
  const ende = Date.now() + (msLeft ?? 0);
  const tick = () => {
    const left = ende - Date.now();
    $("#warten-text").textContent = left > 1500 ? `${text} Noch etwa ${mmss(left)}.` : text;
  };
  tick();
  const timer = setInterval(tick, 500);
  zustand.stopUhr = () => clearInterval(timer);
}

function handle(msg) {
  switch (msg.t) {
    case "phase":
      if (msg.phase !== "runde") return verlassen();
      $("#runde-titel").textContent = `Runde ${msg.runde}`;
      break;
    case "warten":
      warten(msg.grund, msg.msLeft);
      break;
    case "gespraech":
      gespraech(msg);
      break;
    case "nachricht":
      chat.add(msg.von, msg.text);
      break;
    case "tippt":
      chat.tipptAn(3000);
      break;
    case "blockiert":
      blockiert(msg.wo);
      break;
    case "urteil":
      urteil(msg.msLeft);
      break;
    case "aufloesung":
      aufloesung(msg);
      break;
    case "gehalten":
      gehalten(msg.gehaltenFuer);
      break;
    case "abgebrochen":
      ergebnis("✂️", "Dieses Gespräch zählt nicht", {
        verbindung: "Die Verbindung ist abgebrochen.",
        "kein-urteil": "Es wurde kein Urteil abgegeben.",
        lehrperson: "Die Lehrperson hat die Runde beendet.",
      }[msg.grund] ?? "", msg.naechsterIn);
      break;
    case "ersetzt":
      zustand.ersetzt = true;
      ergebnis("📱", "In einem anderen Fenster geöffnet", "Spielen Sie bitte nur in einem Fenster.");
      break;
    case "ende":
      verlassen();
      break;
    default:
      break;
  }
}

function gespraech(msg) {
  teil("runde-chat");
  $("#rolle").replaceChildren(
    el("strong", {}, "Mensch oder Bot?"),
    el("span", {}, "Chatten Sie und finden Sie heraus, wer am anderen Ende sitzt. Ist es ein Mensch, rät er oder sie dasselbe über Sie: Wirken Sie menschlich! Keine echten Namen."),
  );
  $("#ki-zeile").textContent = "Ihr Gegenüber ist ein Mensch aus der Klasse oder ein KI-Bot (Claude). Auflösung nach dem Gespräch.";
  chat.leeren();
  for (const m of msg.verlauf ?? []) chat.add(m.von, m.text);
  if (!msg.verlauf?.length) chat.add("system", "Schreiben Sie die erste Nachricht oder warten Sie auf Ihr Gegenüber.");
  $("#chat-hinweis").hidden = true;
  $("#eingabe-nachricht").value = "";
  $("#zeichen").textContent = "0 / 200";
  zustand.stopUhr = countdown($("#uhr"), msg.msLeft, { balken: $("#balken") });
  $("#eingabe-nachricht").focus();
}

function blockiert(wo) {
  if (wo === "begruendung") {
    $("#urteil-fehler").textContent = "Diese Begründung geht so nicht. Bitte ohne Beleidigungen.";
    $("#urteil-fehler").hidden = false;
    $("#btn-urteil").disabled = false;
    return;
  }
  const h = $("#chat-hinweis");
  h.textContent = wo === "tempo"
    ? "Etwas langsamer, bitte. Die Nachricht wurde nicht gesendet."
    : "Diese Nachricht wurde nicht zugestellt: Sie enthält ein beleidigendes Wort.";
  h.hidden = false;
  setTimeout(() => (h.hidden = true), 5000);
}

let letztesTippt = 0;
const eingabe = $("#eingabe-nachricht");
eingabe.addEventListener("input", () => {
  $("#zeichen").textContent = `${eingabe.value.length} / 200`;
  if (Date.now() - letztesTippt > 1500 && eingabe.value.trim()) {
    letztesTippt = Date.now();
    wsSend({ t: "tippt" });
  }
});
eingabe.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("#form-chat").requestSubmit();
  }
});
$("#form-chat").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = eingabe.value.trim();
  if (!text) return;
  wsSend({ t: "nachricht", text });
  eingabe.value = "";
  $("#zeichen").textContent = "0 / 200";
  letztesTippt = 0;
});

// ---------- Urteil ----------

const wahl = { urteil: null, sicher: false };

function knopfwahl(gruppe, onWahl) {
  for (const b of gruppe.querySelectorAll("button")) {
    b.addEventListener("click", () => {
      for (const x of gruppe.querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
      onWahl(b.dataset.wert);
    });
  }
}
knopfwahl($("#wahl-urteil"), (w) => (wahl.urteil = w));
knopfwahl($("#wahl-sicher"), (w) => (wahl.sicher = w === "sicher"));

const grund = $("#eingabe-grund");
grund.addEventListener("input", () => ($("#grund-zeichen").textContent = `${grund.value.length} / 100`));

function urteil(msLeft) {
  teil("runde-urteil");
  wahl.urteil = null;
  wahl.sicher = false;
  for (const b of $("#wahl-urteil").querySelectorAll("button")) b.setAttribute("aria-pressed", "false");
  for (const b of $("#wahl-sicher").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.wert === "eher"));
  grund.value = "";
  $("#grund-zeichen").textContent = "0 / 100";
  $("#urteil-fehler").hidden = true;
  $("#btn-urteil").disabled = false;
  zustand.stopUhr = countdown($("#uhr-urteil"), msLeft);
}

$("#runde-urteil").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = $("#urteil-fehler");
  if (!wahl.urteil) {
    f.textContent = "Wählen Sie «Mensch» oder «Bot».";
    f.hidden = false;
    return;
  }
  if (grund.value.trim().length < 2) {
    f.textContent = "Bitte begründen Sie Ihr Urteil kurz.";
    f.hidden = false;
    return;
  }
  $("#btn-urteil").disabled = true;
  wsSend({ t: "urteil", urteil: wahl.urteil, sicher: wahl.sicher, begruendung: grund.value.trim() });
});

function ergebnis(symbol, titel, text, naechsterIn = null, zusatz = null) {
  teil("runde-ergebnis");
  const hinweis = el("p", { class: "klein" }, "Das nächste Gespräch startet gleich.");
  $("#runde-ergebnis").replaceChildren(
    el("p", { class: "symbol", "aria-hidden": "true" }, symbol),
    el("p", { class: "gross" }, titel),
    // replaceChildren schreibt null als Text «null»: darum "".
    text ? el("p", {}, text) : "",
    zusatz ?? "",
    hinweis,
  );
  if (naechsterIn) {
    const ende = Date.now() + naechsterIn;
    const tick = () => {
      const left = ende - Date.now();
      hinweis.textContent = left > 1500 ? `Das nächste Gespräch startet in etwa ${mmss(left)}.` : "Das nächste Gespräch startet gleich.";
    };
    tick();
    const timer = setInterval(tick, 500);
    zustand.stopUhr = () => clearInterval(timer);
  }
}

function aufloesung(msg) {
  const bot = msg.war === "bot";
  const titel = bot ? `Es war ein Bot: Team ${msg.team}${msg.version ? ` (v${msg.version})` : ""}` : "Es war ein Mensch aus der Klasse";
  const text = msg.richtig === null ? "Sie haben kein Urteil abgegeben." : msg.richtig ? "Ihr Urteil war richtig." : "Ihr Urteil war falsch.";
  // Bei Mensch-Paaren: wofür hat das Gegenüber mich gehalten?
  const zusatz = bot ? null : el("p", { class: "hinweis", id: "gehalten" });
  ergebnis(bot ? "🤖" : "🙂", titel, text, msg.naechsterIn, zusatz);
  if (!bot) {
    if (msg.gehaltenFuer) gehalten(msg.gehaltenFuer);
    else zusatz.textContent = msg.gegenueberEntscheidet ? "Ihr Gegenüber entscheidet noch, wofür es Sie hält …" : "Ihr Gegenüber hat kein Urteil abgegeben.";
  }
}

function gehalten(urteil) {
  const box = $("#gehalten");
  if (!box) return;
  box.textContent = urteil === "mensch"
    ? "🙂 Ihr Gegenüber hat Sie für einen Menschen gehalten. Gut gemacht!"
    : urteil === "bot"
      ? "🤖 Ihr Gegenüber hat Sie für einen Bot gehalten. Woran könnte das gelegen haben?"
      : "Ihr Gegenüber hat kein Urteil abgegeben.";
}

// ---------- Los ----------

if (zustand.code) lobby();
else zeige("ansicht-start");

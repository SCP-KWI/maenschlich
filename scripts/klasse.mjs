// Simulierte Schulklasse für einen Probelauf von Hand: Sie spielen selbst eine Schülerin oder
// einen Schüler (und gleichzeitig die Lehrperson auf /lehrer), der Rest der Klasse ist simuliert.
//
//   node scripts/klasse.mjs --url http://localhost:3000 --code KLASSENCODE [--sus 22]
//   npm run klasse                (lokal: Adresse localhost:3000, Code aus .env.lokal)
//
// Ablauf: Eröffnen Sie auf /lehrer eine Sitzung (Phase «Bauen»). Das Skript gründet dann
// 11 Teams mit unterschiedlich guten Prompts, verbindet 22 simulierte SuS (2 pro Team) und
// bleibt verbunden. Sie steuern die Phasen wie in der Lektion:
//   - Runde: Die simulierten SuS chatten wie Menschen (Mundart, kurze Antworten, Tippzeit),
//     grüssen, fragen, antworten und geben ein Urteil mit Begründung ab.
//   - Überarbeiten: Jedes Team speichert nach 20–90 s eine verbesserte Version.
// Die simulierten Menschen antworten mit vorbereiteten Sätzen (kein Sprachmodell): Wer mit
// ihnen chattet, merkt also bald, dass etwas komisch ist. Die Bots dagegen sind echt.
// Beenden mit Ctrl+C.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const URL_BASE = (args.url ?? "http://localhost:3000").replace(/\/$/, "");
// Ohne --code: den ersten Klassencode aus .env.lokal nehmen (lokaler Probelauf).
function codeAusEnvLokal() {
  try {
    const line = readFileSync(".env.lokal", "utf8").split("\n").find((l) => l.startsWith("CLASS_CODES="));
    return line?.split("=")[1].split(",")[0].split(":")[1] ?? "";
  } catch {
    return "";
  }
}
const CODE = (args.code ?? codeAusEnvLokal()).trim().toUpperCase();
const ANZAHL = Number(args.sus ?? 22);
if (!CODE) {
  console.error("Bitte --code KLASSENCODE angeben (aus der .env).");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const zwischen = (a, b) => a + Math.random() * (b - a);
const zeit = () => new Date().toLocaleTimeString("de-CH");

async function api(pfad, { method = "GET", body, headers = {} } = {}) {
  try {
    const res = await fetch(URL_BASE + pfad, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  } catch {
    return { status: 0, data: {} };
  }
}

// ---------- Teams: unterschiedlich gute Prompts, wie sie in einer Klasse entstehen ----------

import { TEAMS } from "./teams.mjs";

// ---------- Wie simulierte Menschen chatten ----------

const ANTWORTEN = [
  [/\b(hoi|hey|hallo|hi|sali|grüezi|ciao)\b/i, ["hoi", "hey 🙂", "sali", "hoii", "hey"]],
  [/wie geht|wie gahts|wie gaht|wie läufts|wie lauft/i, ["guet und dir?", "ganz ok, bin müed", "passt, und bi dir?", "geht so haha"]],
  [/\bbot\b|ki\b|künstlich|mensch/i, ["nei 😂", "bin kein bot lol", "würd en bot das säge?", "haha nei", "sicher nöd"]],
  [/wohn|woher|wo bisch|wo bist/i, ["wiedikon", "altstetten", "in oerlike", "witikon, wieso?"]],
  [/hobby|freizyt|freizeit|machsch|machst du|am wochenende|weekend/i, ["unihockey und gamen", "nix spezielles, chillen", "tanze", "bin oft im usgang", "netflix 😅"]],
  [/\d+\s*[*x×+\-/]\s*\d+|rechne|mathe/i, ["kei ahnig, bin schlecht in mathe", "muss ich das wüsse? 😅", "frag mich nöd so züg", "ehm ca 400?"]],
  [/zmittag|essen|gässe|gegessen/i, ["pasta in der mensa", "nüt, hatte kei hunger", "döner", "sandwich vom coop"]],
  [/fach|schule|lehrer|prüfig|prüfung/i, ["sport isch am beste", "geschichte eigentlich", "mathe nöd 😂", "hüt hemmer prüefig gha, uff"]],
  [/geschwüschter|geschwister|bruder|schwester/i, ["en chliine brüeder", "nei, einzelkind", "zwei schwöstere"]],
  [/\?$/, ["hmm weiss nöd", "keine ahnung ehrlich gsait", "wieso fragsch?", "gueti frag haha", "chunnt druf a"]],
];
const SONST = ["ok", "haha", "ja", "stimmt", "lol", "aso", "voll", "😂", "ja eh"];
const FRAGEN = [
  "hoi", "wie gahts?", "bisch du en bot?", "was machsch i dinere freizyt?", "was isch 17*23?", "wo wohnsch?",
  "was hesch hüt zmittag gha?", "was isch dis lieblingsfach?", "hesch geschwüschterti?", "was machsch am wochenende?",
  "wie alt bisch?", "was hesch zletscht für en film gluegt?", "tippsch du schnell oder langsam?",
];
const GRUND_BOT = ["zu perfekt gschribe", "antwortet zu schnell", "zu höflich", "kei tippfehler", "weiss alles", "fragt immer zrugg", "komisch formell", "zu vill emojis"];
const GRUND_MENSCH = ["schribt wie mir", "tippfehler", "het insider gwüsst", "wirkt normal", "kurzi antworte", "het nöd alles gwüsst", "mundart wie mir"];

function antwortAuf(text) {
  for (const [re, list] of ANTWORTEN) if (re.test(text)) return pick(list);
  return pick(SONST);
}

// ---------- Simulierte SuS ----------

let taktZaehler = { gespraeche: 0, mensch: 0, bot: 0, aussetzen: 0, urteile: 0 };

class Sim {
  constructor(nr, team) {
    this.nr = nr;
    this.team = team;
    this.pid = randomUUID();
    this.ws = null;
    this.aktiv = false;
    this.letzteNachricht = 0;
    this.gesehen = [];
  }

  verbinden() {
    const ws = new WebSocket(`${URL_BASE.replace(/^http/, "ws")}/ws`);
    this.ws = ws;
    ws.addEventListener("open", () => ws.send(JSON.stringify({ t: "hallo", klassencode: CODE, pid: this.pid, teamId: this.team.id })));
    ws.addEventListener("message", (e) => this.handle(JSON.parse(e.data)).catch(() => {}));
    ws.addEventListener("close", () => {
      if (this.ws !== ws || beenden) return;
      setTimeout(() => this.verbinden(), 2000); // z. B. nach einem Server-Neustart
    });
  }

  send(msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  async tippen(text) {
    // Menschen lesen kurz, tippen dann 3–5 Zeichen pro Sekunde.
    await sleep(zwischen(1200, 3500));
    const ende = Date.now() + (text.length / zwischen(3, 5)) * 1000;
    while (Date.now() < ende) {
      if (!this.aktiv) return false;
      this.send({ t: "tippt" });
      await sleep(1500);
    }
    if (!this.aktiv) return false;
    this.send({ t: "nachricht", text });
    this.letzteAktivitaet = Date.now();
    return true;
  }

  async handle(msg) {
    if (msg.t === "phase") onPhase(msg);
    if (msg.t === "gespraech" && !msg.fortsetzung) {
      this.offen = null;
      this.aktiv = true;
      this.gegruesst = false;
      this.letzteAktivitaet = Date.now();
      taktZaehler.gespraeche += 1;
      this.chatten(msg.msLeft);
    } else if (msg.t === "nachricht" && msg.von === "gegenueber" && this.aktiv) {
      this.letzteAktivitaet = Date.now();
      const gruss = /\b(hoi|hey|hallo|hi|sali)\b/i.test(msg.text);
      // Fragen beantworten, einen Gruss erwidern, auf anderes nur manchmal reagieren
      // (sonst schreiben sich zwei simulierte Menschen endlos «haha» hin und her).
      if (msg.text.includes("?") || (gruss && !this.gegruesst) || Math.random() < 0.2) this.antworten(msg.text);
    } else if (msg.t === "tippt") {
      this.letzteAktivitaet = Date.now();
    } else if (msg.t === "urteil") {
      this.aktiv = false;
      await sleep(zwischen(3000, Math.max(4000, msg.msLeft * 0.6)));
      const urteil = Math.random() < 0.5 ? "mensch" : "bot";
      this.send({ t: "urteil", urteil, sicher: Math.random() < 0.4, begruendung: pick(urteil === "bot" ? GRUND_BOT : GRUND_MENSCH) });
      taktZaehler.urteile += 1;
    } else if (msg.t === "aufloesung") {
      taktZaehler[msg.war] += 1;
    } else if (msg.t === "warten" && msg.grund === "aussetzen") {
      taktZaehler.aussetzen += 1;
    } else if (["abgebrochen", "warten"].includes(msg.t)) {
      this.aktiv = false;
    }
  }

  /** Eine Antwort nach der anderen; kommen mehrere Nachrichten, gilt die neueste. */
  async antworten(text) {
    this.offen = text;
    if (this.antwortet) return;
    this.antwortet = true;
    try {
      while (this.offen && this.aktiv) {
        const frage = this.offen;
        this.offen = null;
        if (/\b(hoi|hey|hallo|hi|sali)\b/i.test(frage)) this.gegruesst = true;
        if (!(await this.tippen(antwortAuf(frage)))) break;
      }
    } finally {
      this.antwortet = false;
    }
  }

  /** Alle fragen und antworten: grüssen (manchmal zuerst), bei Stille eine Frage stellen. */
  async chatten(msLeft) {
    const ende = Date.now() + msLeft - 8000;
    const fragen = [...FRAGEN].sort(() => Math.random() - 0.5);
    if (Math.random() < 0.5) {
      await sleep(zwischen(1500, 5000));
      if (this.aktiv && !this.gegruesst && Date.now() - this.letzteAktivitaet > 1200) {
        this.gegruesst = true;
        await this.tippen(pick(["hoi", "hey", "sali", "hoi 🙂"]));
      }
    }
    while (this.aktiv && Date.now() < ende) {
      await sleep(1000);
      const still = Date.now() - this.letzteAktivitaet;
      if (!this.antwortet && still > zwischen(7000, 12_000) && fragen.length) {
        this.letzteAktivitaet = Date.now();
        await this.tippen(fragen.shift());
        this.letzteAktivitaet = Date.now();
      }
    }
  }
}

// ---------- Phasen ----------

let beenden = false;
let letztePhase = null;
let letzteRunde = 0;
const teams = [];

function onPhase(msg) {
  const key = `${msg.phase}:${msg.runde}`;
  if (key === letztePhase) return;
  letztePhase = key;
  if (msg.phase === "runde") {
    letzteRunde = msg.runde;
    console.log(`${zeit()}  Runde ${msg.runde} läuft. Die simulierte Klasse spielt mit.`);
  } else if (msg.phase === "ueberarbeiten") {
    console.log(`${zeit()}  Überarbeiten: Die Teams speichern in den nächsten 20–90 s eine neue Version.`);
    for (const t of teams) {
      setTimeout(async () => {
        t.version = { ...t.version, ...pick([t.def.v2, t.def.v2, { ...t.def.v2, frei: `${t.def.v2.frei ?? ""} Schreib nie mehr als zwei Sätze.`.trim() }]) };
        const r = await api("/api/team/version", { method: "POST", headers: { "x-teamcode": t.code, "x-teamschluessel": t.schluessel }, body: { felder: t.version, tempo: t.def.tempo } });
        if (r.status === 200) console.log(`${zeit()}    Team ${t.name}: v${r.data.nr} gespeichert`);
      }, zwischen(20_000, 90_000));
    }
  } else {
    console.log(`${zeit()}  Phase: ${msg.phase}`);
  }
}

setInterval(() => {
  const z = taktZaehler;
  if (z.gespraeche + z.aussetzen === 0) return;
  console.log(`${zeit()}    Sim-SuS bisher: ${z.gespraeche} Gespräche, ${z.aussetzen}× ausgesetzt · Gegenüber war ${z.mensch}× Mensch, ${z.bot}× Bot · ${z.urteile} Urteile`);
}, 60_000).unref();

// ---------- Start ----------

console.log(`Simulierte Klasse für ${URL_BASE}, ${ANZAHL} SuS.`);
let sitzung = null;
for (;;) {
  const r = await api("/api/sitzung", { headers: { "x-klassencode": CODE } });
  if (r.status === 401) {
    console.error("Der Klassencode stimmt nicht.");
    process.exit(1);
  }
  sitzung = r.data.sitzung;
  if (sitzung?.phase === "bauen") break;
  console.log(`${zeit()}  Warte auf eine Sitzung in der Phase «Bauen» (jetzt: ${sitzung?.phase ?? "keine Sitzung"}). Eröffnen Sie auf /lehrer eine neue Sitzung (oder löschen Sie die alte).`);
  await sleep(5000);
}

const bestehend = new Set((await api("/api/sitzung", { headers: { "x-klassencode": CODE } })).data.teams?.map((t) => t.name) ?? []);
for (const def of TEAMS.slice(0, Math.ceil(ANZAHL / 2))) {
  let name = def.name;
  for (let i = 2; bestehend.has(name); i++) name = `${def.name} ${i}`;
  const r = await api("/api/team", { method: "POST", headers: { "x-klassencode": CODE }, body: { name } });
  if (r.status !== 200) {
    console.error(`Team ${name} konnte nicht gegründet werden: ${r.data.error}`);
    continue;
  }
  const team = { ...r.data, def, version: { ...def.v1 } };
  await api("/api/team/version", { method: "POST", headers: { "x-teamcode": team.code, "x-teamschluessel": team.schluessel }, body: { felder: team.version, tempo: team.def.tempo } });
  teams.push(team);
}
console.log(`${zeit()}  ${teams.length} Teams gegründet, je v1 gespeichert: ${teams.map((t) => t.name).join(", ")}`);

const sims = [];
for (let i = 0; i < ANZAHL; i++) {
  const team = teams[Math.floor(i / 2) % teams.length];
  const s = new Sim(i + 1, team);
  s.verbinden();
  sims.push(s);
}
console.log(`${zeit()}  ${sims.length} simulierte SuS verbunden. Starten Sie auf /lehrer die Runde, wenn Sie bereit sind.`);
console.log("            (Beenden mit Ctrl+C)");

process.on("SIGINT", () => {
  beenden = true;
  for (const s of sims) s.ws?.close();
  console.log("\nSimulierte Klasse abgemeldet.");
  process.exit(0);
});

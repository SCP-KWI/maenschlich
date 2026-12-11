// Simulation einer ganzen Klasse über WebSockets: 12 Teams, 24 SuS, zwei Runden,
// ungerade Zahlen, Verbindungsabbrüche mitten im Gespräch, Spätankömmlinge.
// Startet einen eigenen Server (Testmodus ohne API, Zeiten verkürzt) und prüft danach:
//   - nie mit dem eigenen Bot verbunden
//   - Ratende bekommen etwa halb-halb Menschen und Bots als Gegenüber
//   - alle raten in jedem Gespräch, in Mensch-Paaren beide
//   - Abbrüche werden sauber behandelt, Wiederverbinden setzt das Gespräch fort
//
//   node test/simulation.mjs            (Testmodus, kostet nichts)
//   ECHT=1 node test/simulation.mjs     (Bots über die echte API, braucht ANTHROPIC_API_KEY)

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3322;
const BASE = `http://127.0.0.1:${PORT}`;
const ECHT = process.env.ECHT === "1";
const FAKTOR = Number(process.env.ZEIT_FAKTOR ?? (ECHT ? 0.25 : 0.05));
const TAKTE_PRO_RUNDE = Number(process.env.TAKTE ?? 4);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEHRER = { "x-lehrercode": "sim-lehrer" };

// ---------- Server ----------

const env = {
  ...process.env,
  PORT: String(PORT),
  CLASS_CODES: "sim:SIMCODE",
  LEHRER_CODE: "sim-lehrer",
  DB_DATEI: ":memory:",
  BOT_MODE: ECHT ? "echt" : "fake",
  ZEIT_FAKTOR: String(FAKTOR),
  LIMIT_CHAT_PRO_MINUTE: "200",
  NODE_ENV: "production",
};
const server = spawn(process.execPath, [path.join(here, "..", "server", "index.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
const serverLog = [];
server.stdout.on("data", (d) => serverLog.push(String(d)));
server.stderr.on("data", (d) => serverLog.push(String(d)));

async function api(pfad, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(BASE + pfad, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

for (let i = 0; i < 50; i++) {
  try {
    if ((await api("/api/health")).status === 200) break;
  } catch { /* startet noch */ }
  await sleep(100);
}

// ---------- Klasse vorbereiten ----------

const sitzung = (await api("/api/lehrer/sitzung", { method: "POST", body: { klasse: "sim" }, headers: LEHRER })).data.id;
// Klassencode für die Lehrperson (Tafel), nur mit Lehrpersonen-Code
const klassencodeLP = (await api(`/api/lehrer/sitzung/${sitzung}`, { headers: LEHRER })).data.sitzung.klassencodes;
const klassencodeListe = (await api("/api/lehrer/sitzungen", { headers: LEHRER })).data.klassencodes;
const klassencodeOhne = (await api(`/api/lehrer/sitzung/${sitzung}`)).status;
const TIERE = ["Pinguin", "Fuchs", "Dachs", "Luchs", "Biber", "Eule", "Gämse", "Igel", "Otter", "Wolf", "Steinbock", "Murmeli"];
const teams = [];
for (const name of TIERE) {
  const t = (await api("/api/team", { method: "POST", body: { name }, headers: { "x-klassencode": "SIMCODE" } })).data;
  await api("/api/team/version", {
    method: "POST",
    headers: { "x-teamcode": t.code, "x-teamschluessel": t.schluessel },
    body: { felder: { persona: `Du bist ${name}-Fan, 17, aus Zürich.`, ton: "kurz, klein geschrieben", nutzer: "Mitschüler*innen", umfang: "nur Alltag" } },
  });
  teams.push(t);
}

// ---------- Simulierte SuS ----------

const GRUENDE = ["zu perfekte Rechtschreibung", "antwortet zu schnell", "wirkt normal", "kannte Insider", "Tippfehler wie ein Mensch"];

class Schueler {
  constructor(nr, team) {
    this.nr = nr;
    this.pid = randomUUID();
    this.team = team;
    this.log = [];
    this.gegenueber = { mensch: 0, bot: 0 };
    this.gehalten = 0;
    this.ws = null;
    this.chatAktiv = false;
    this.plan = null; // { trennenNachMs, wiederNachMs }
    this.wiederAufgenommen = 0;
  }
  verbinden() {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      this.ws = ws;
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ t: "hallo", klassencode: "SIMCODE", pid: this.pid, teamId: this.team?.id ?? null }));
        resolve();
      });
      ws.addEventListener("message", (e) => this.handle(JSON.parse(e.data)));
      ws.addEventListener("close", () => {
        if (this.ws === ws) this.ws = null;
      });
    });
  }
  trennen() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.chatAktiv = false;
  }
  send(msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }
  async handle(msg) {
    this.log.push(msg);
    if (msg.t === "gespraech") {
      if (msg.fortsetzung) this.wiederAufgenommen += 1;
      this.chatAktiv = true;
      if (!msg.fortsetzung) this.chatten(msg.msLeft);
      if (this.plan && !msg.fortsetzung && !this.plan.done) {
        this.plan.done = true;
        setTimeout(async () => {
          this.trennen();
          if (this.plan.wiederNachMs != null) {
            await sleep(this.plan.wiederNachMs);
            await this.verbinden();
          }
        }, this.plan.trennenNachMs);
      }
    } else if (msg.t === "nachricht" && msg.von === "gegenueber" && msg.text.startsWith("frage") && this.chatAktiv) {
      await sleep(30 + Math.random() * 120);
      this.send({ t: "tippt" });
      this.send({ t: "nachricht", text: `antwort von ${this.nr}` });
    } else if (msg.t === "urteil") {
      this.chatAktiv = false;
      await sleep(50 + Math.random() * Math.min(400, msg.msLeft / 3));
      this.send({
        t: "urteil",
        urteil: Math.random() < 0.5 ? "mensch" : "bot",
        sicher: Math.random() < 0.5,
        begruendung: GRUENDE[Math.floor(Math.random() * GRUENDE.length)],
      });
    } else if (msg.t === "aufloesung") {
      this.chatAktiv = false;
      this.gegenueber[msg.war] += 1;
      if (msg.gehaltenFuer) this.gehalten += 1;
    } else if (msg.t === "gehalten") {
      if (msg.gehaltenFuer) this.gehalten += 1;
    } else if (["abgebrochen", "warten"].includes(msg.t)) {
      this.chatAktiv = false;
    }
  }
  async chatten(msLeft) {
    const n = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n && this.chatAktiv; i++) {
      await sleep((msLeft / (n + 1)) * (0.6 + Math.random() * 0.4));
      if (!this.chatAktiv) return;
      this.send({ t: "tippt" });
      this.send({ t: "nachricht", text: `frage ${i + 1} von ${this.nr}: was machst du so?` });
    }
  }
}

const schueler = teams.flatMap((t, i) => [new Schueler(2 * i, t), new Schueler(2 * i + 1, t)]);
for (const s of schueler) await s.verbinden();

async function snapshot() {
  return (await api(`/api/lehrer/sitzung/${sitzung}`, { headers: LEHRER })).data;
}

async function warteAufTakt(nr) {
  for (let i = 0; i < 2000; i++) {
    const d = await snapshot();
    if (d.live.takt && d.live.takt.nr >= nr) return d;
    await sleep(50);
  }
  throw new Error(`Takt ${nr} kam nicht`);
}

async function warteAufPhase(phase) {
  for (let i = 0; i < 2000; i++) {
    const d = await snapshot();
    if (d.sitzung.phase === phase) return d;
    await sleep(50);
  }
  throw new Error(`Phase ${phase} kam nicht`);
}

const ereignisse = [];

// ---------- Runde 1: 24 SuS, Abbrüche, ein Spätankömmling (dann 25) ----------

schueler[3].plan = { trennenNachMs: 1000 * FAKTOR * 20, wiederNachMs: 1000 * FAKTOR * 5 }; // kommt zurück
schueler[8].plan = { trennenNachMs: 1000 * FAKTOR * 20, wiederNachMs: null }; // bleibt weg
await api("/api/lehrer/phase", { method: "POST", body: { sitzung, phase: "runde" }, headers: LEHRER });
let taktStart = (await snapshot()).live.takt?.nr ?? 0;
await warteAufTakt(taktStart + 1);
const spaet = new Schueler(99, null); // ohne Team
await spaet.verbinden();
schueler.push(spaet);
ereignisse.push("Runde 1: Spätankömmling ohne Team im ersten Takt verbunden");
const ersterTakt = (await snapshot()).live.takt.nr;
await warteAufTakt(ersterTakt + TAKTE_PRO_RUNDE - 1);
await api("/api/lehrer/phase", { method: "POST", body: { sitzung, phase: "ueberarbeiten" }, headers: LEHRER });
await warteAufPhase("ueberarbeiten");
ereignisse.push("Runde 1 nach dem laufenden Takt beendet");

// Überarbeiten: v2 für alle Teams, ein Team wird gesperrt
for (const t of teams) {
  await api("/api/team/version", {
    method: "POST",
    headers: { "x-teamcode": t.code, "x-teamschluessel": t.schluessel },
    body: { felder: { persona: `Du bist ein ${t.name}-Fan, 17, Wiedikon.`, ton: "ganz kurz, tippfehler", nutzer: "Klasse", umfang: "Alltag" } },
  });
}
// Team 1 stellt zusätzlich das Tempo ein, dann ändert es nur das Tempo (v3 übernimmt den Regel-Check)
const tempoTeam = { "x-teamcode": teams[1].code, "x-teamschluessel": teams[1].schluessel };
const felderT1 = { persona: `Du bist ein ${teams[1].name}-Fan, 17, Wiedikon.`, ton: "ganz kurz, tippfehler", nutzer: "Klasse", umfang: "Alltag" };
await api("/api/team/version", { method: "POST", headers: tempoTeam, body: { felder: felderT1, tempo: { tippen: "langsam", bedenken: "kurz" } } });
await sleep(1500);
const nurTempo = await api("/api/team/version", { method: "POST", headers: tempoTeam, body: { felder: felderT1, tempo: { tippen: "langsam", bedenken: "kurz", abgelenkt: true } } });
const gleich = await api("/api/team/version", { method: "POST", headers: tempoTeam, body: { felder: felderT1, tempo: { tippen: "langsam", bedenken: "kurz", abgelenkt: true } } });
const t1 = (await api("/api/team", { headers: tempoTeam })).data;
const tempoOk = nurTempo.data.nr === 4 && gleich.data.unveraendert === true &&
  t1.versionen.at(-1).tempo.abgelenkt === true && t1.versionen.at(-1).tempo.tippen === "langsam" &&
  t1.versionen.at(-1).pruefung?.status === t1.versionen.at(-2).pruefung?.status && t1.versionen[0].tempo.tippen === "normal";
ereignisse.push(`Team ${teams[1].name}: Tempo eingestellt (v3), nur Tempo geändert (v4), Regel-Check übernommen`);

const gesperrt = teams[5];
await api("/api/lehrer/sperren", { method: "POST", body: { team: gesperrt.id, gesperrt: true }, headers: LEHRER });

// ---------- Runde 2: Schüler 8 ist schon weg, Schüler 10 geht auch → 23, ungerade ----------

schueler[10].trennen();
const aktiv2 = schueler.filter((s) => s.ws);
ereignisse.push(`Runde 2: ${aktiv2.length} SuS verbunden, Team ${gesperrt.name} gesperrt`);
await api("/api/lehrer/phase", { method: "POST", body: { sitzung, phase: "runde" }, headers: LEHRER });
taktStart = (await snapshot()).live.takt?.nr ?? 0;
await warteAufTakt(taktStart + 1);
const t2 = (await snapshot()).live.takt.nr;
await warteAufTakt(t2 + TAKTE_PRO_RUNDE - 1);
await api("/api/lehrer/phase", { method: "POST", body: { sitzung, phase: "auswertung" }, headers: LEHRER });
const ende = await warteAufPhase("auswertung");

// ---------- Auswertung ----------

const report = (await api(`/api/lehrer/auswertung/${sitzung}`, { headers: LEHRER })).data;
const fehler = [];
const teamName = new Map(teams.map((t) => [t.id, t.name]));

let eigenerBot = 0;
let mensch = 0;
let bot = 0;
let aufGesperrt = 0;
for (const s of schueler) {
  for (const m of s.log.filter((x) => x.t === "aufloesung")) {
    if (m.war === "bot") {
      bot += 1;
      if (s.team && m.team === teamName.get(s.team.id)) eigenerBot += 1;
      if (m.team === gesperrt.name && m.version === 2) aufGesperrt += 1;
    } else mensch += 1;
  }
}
if (JSON.stringify(klassencodeLP) !== '["SIMCODE"]') fehler.push(`Klassencode in der LP-Ansicht: ${JSON.stringify(klassencodeLP)}`);
if (JSON.stringify(klassencodeListe) !== '{"sim":["SIMCODE"]}') fehler.push(`Klassencode in der Sitzungsliste: ${JSON.stringify(klassencodeListe)}`);
if (klassencodeOhne !== 401) fehler.push(`LP-Ansicht ohne Lehrpersonen-Code: ${klassencodeOhne}`);
if (eigenerBot) fehler.push(`${eigenerBot}× mit dem eigenen Bot verbunden`);
if (aufGesperrt) fehler.push(`${aufGesperrt}× mit dem gesperrten Bot verbunden`);
const anteil = mensch / (mensch + bot);
if (anteil < 0.4 || anteil > 0.6) fehler.push(`Menschenanteil ${anteil.toFixed(2)} ausserhalb 0.4–0.6`);

const dabei = schueler.filter((s) => s !== schueler[8]);
const nieMensch = dabei.filter((s) => s.gegenueber.mensch === 0).map((s) => s.nr);
const nieBot = dabei.filter((s) => s.gegenueber.bot === 0).map((s) => s.nr);
if (nieMensch.length) fehler.push(`nie mit einem Menschen: ${nieMensch.join(", ")}`);
if (nieBot.length) fehler.push(`nie mit einem Bot: ${nieBot.join(", ")}`);
// In Mensch-Paaren raten beide: Fast alle fertigen Paare haben zwei Urteile.
const paare = ende.gespraeche.filter((g) => g.art === "mensch" && g.status === "fertig");
const zweiUrteile = paare.filter((g) => g.urteile.length === 2).length;
if (paare.length === 0 || zweiUrteile / paare.length < 0.8) fehler.push(`nur ${zweiUrteile}/${paare.length} Mensch-Paare mit zwei Urteilen`);
const gehalten = schueler.reduce((n, s) => n + s.gehalten, 0);
if (gehalten === 0) fehler.push("niemand hat erfahren, wofür er gehalten wurde");
// Bots beginnen das Gespräch, wenn niemand schreibt
let botBeginnt = 0;
for (const g of ende.gespraeche.filter((x) => x.art === "bot").slice(0, 40)) {
  const d = (await api(`/api/lehrer/gespraech/${g.id}`, { headers: LEHRER })).data;
  if (d.nachrichten[0]?.von === "g") botBeginnt += 1;
}

if (schueler[3].wiederAufgenommen < 1) fehler.push("Schüler 3: Gespräch nach dem Wiederverbinden nicht fortgesetzt");
const s8 = ende.gespraeche.filter((g) => g.status === "abgebrochen");
if (s8.length < 1) fehler.push("kein abgebrochenes Gespräch, obwohl Schüler 8 die Verbindung verlor");
const partnerInfo = schueler.some((s) => s !== schueler[8] && s.log.some((m) => m.t === "abgebrochen" && m.grund === "verbindung"));
const offen = ende.gespraeche.filter((g) => g.status === "laeuft" || g.status === "urteil");
if (offen.length) fehler.push(`${offen.length} Gespräche nach Rundenende noch offen`);
const fertig = ende.gespraeche.filter((g) => g.status === "fertig");
if (fertig.some((g) => !g.urteile.length || g.urteile.some((u) => !u.begruendung))) fehler.push("fertiges Gespräch ohne Urteil oder Begründung");

// Ausgleich: Jeder (nicht gesperrte) Bot hat etwa gleich viele Gespräche
const proTeam = new Map(teams.filter((t) => t !== gesperrt).map((t) => [t.name, 0]));
for (const g of ende.gespraeche.filter((x) => x.art === "bot" && x.status === "fertig" && proTeam.has(x.team))) {
  proTeam.set(g.team, proTeam.get(g.team) + 1);
}
const spanne = Math.max(...proTeam.values()) - Math.min(...proTeam.values());
if (spanne > 2) fehler.push(`Bots ungleich verteilt: ${[...proTeam.values()].join(" ")}`);
if (!tempoOk) fehler.push(`Tempo nicht richtig gespeichert: ${JSON.stringify(t1.versionen.map((v) => [v.nr, v.tempo, v.pruefung?.status]))}`);

const teamStat = (await api("/api/team", { headers: { "x-teamcode": teams[0].code } })).data.statistik;
// Zweites Gerät ohne Bearbeitungs-Schlüssel: lesen ja, speichern nein
const fremd = await api("/api/team/version", { method: "POST", headers: { "x-teamcode": teams[0].code }, body: { felder: { persona: "fremd" } } });
if (fremd.status !== 403) fehler.push(`Speichern ohne Schlüssel ergab ${fremd.status} statt 403`);
const lesen = await api("/api/team", { headers: { "x-teamcode": teams[0].code } });
if (lesen.status !== 200 || lesen.data.darfBearbeiten !== false) fehler.push("Gerät ohne Schlüssel kann nicht lesen oder darf fälschlich bearbeiten");
if (!teamStat || teamStat.versionen.length !== 2) fehler.push("Team-Statistik fehlt oder hat nicht 2 Versionen");
const fehlerImLog = serverLog.join("").split("\n").filter((l) => /"level":(50|60)|Unbehandelt|TypeError|ReferenceError/.test(l));
if (fehlerImLog.length) fehler.push(`Fehler im Server-Log: ${fehlerImLog.slice(0, 3).join(" | ")}`);

const proBot = report.ranking.map((r) => `${r.team} ${r.menschGehalten}/${r.gespraeche}`);
const ergebnis = {
  datum: new Date().toISOString(),
  modus: ECHT ? "echte API" : "Testmodus ohne API",
  zeitFaktor: FAKTOR,
  sus: { runde1: 25, runde2: aktiv2.length },
  gespraeche: { total: ende.gespraeche.length, fertig: fertig.length, abgebrochen: s8.length },
  urteile: { ueberMensch: mensch, ueberBot: bot, anteilMensch: Number(anteil.toFixed(3)) },
  eigenerBot,
  gesperrterBot: aufGesperrt,
  gegenueberProPerson: Object.fromEntries(dabei.map((s) => [s.nr, s.gegenueber])),
  menschPaareMitZweiUrteilen: `${zweiUrteile}/${paare.length}`,
  botBeginntGespraech: botBeginnt,
  wiederverbunden: schueler[3].wiederAufgenommen,
  partnerUeberAbbruchInformiert: partnerInfo,
  botsProRunde: proBot,
  gespraecheProBot: Object.fromEntries(proTeam),
  tempoGespeichert: tempoOk,
  menschenFuerBotGehalten: report.menschen,
  kosten: ende.sitzung.kosten,
  ereignisse,
  fehler,
};
writeFileSync(path.join(here, `ergebnisse-simulation-${Date.now()}.json`), JSON.stringify(ergebnis, null, 2));

console.log(`Simulation (${ergebnis.modus}, Zeitfaktor ${FAKTOR})`);
console.log(`  SuS: Runde 1 ${ergebnis.sus.runde1}, Runde 2 ${ergebnis.sus.runde2}`);
console.log(`  Gespräche: ${ergebnis.gespraeche.total} (fertig ${fertig.length}, abgebrochen ${s8.length})`);
console.log(`  Urteile: ${mensch}× über einen Menschen, ${bot}× über einen Bot → ${(anteil * 100).toFixed(1)} % Menschen`);
console.log(`  Eigener Bot: ${eigenerBot}×, gesperrter Bot in Runde 2: ${aufGesperrt}×`);
console.log(`  Gegenüber pro Person (Mensch/Bot): ${dabei.map((s) => `${s.gegenueber.mensch}/${s.gegenueber.bot}`).join(" ")}`);
console.log(`  Mensch-Paare mit zwei Urteilen: ${zweiUrteile}/${paare.length} · «gehalten für» erfahren: ${gehalten}× · Bot beginnt: ${botBeginnt}×`);
console.log(`  Wiederverbunden und fortgesetzt: ${schueler[3].wiederAufgenommen}×, Partner über Abbruch informiert: ${partnerInfo}`);
console.log(`  Bots: ${proBot.join(", ")}`);
console.log(`  Fertige Gespräche pro Bot (ohne gesperrten): ${[...proTeam.values()].join(" ")} → Spanne ${spanne}`);
console.log(`  Tempo gespeichert und Regel-Check übernommen: ${tempoOk}`);
console.log(`  Kosten: ${ende.sitzung.kosten.toFixed(4)} USD`);
for (const e of ereignisse) console.log(`  · ${e}`);
console.log(fehler.length ? `FEHLER:\n  - ${fehler.join("\n  - ")}` : "Alle Prüfungen bestanden.");

for (const s of schueler) s.trennen();
server.kill();
process.exit(fehler.length ? 1 : 0);

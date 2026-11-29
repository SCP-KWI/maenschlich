// Simulation einer ganzen Klasse über WebSockets: 12 Teams, 24 SuS, zwei Runden,
// ungerade Zahlen, Verbindungsabbrüche mitten im Gespräch, Spätankömmlinge.
// Startet einen eigenen Server (Testmodus ohne API, Zeiten verkürzt) und prüft danach:
//   - nie mit dem eigenen Bot verbunden
//   - Fragende bekommen etwa halb-halb Menschen und Bots
//   - alle erleben beide Rollen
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
const TIERE = ["Pinguin", "Fuchs", "Dachs", "Luchs", "Biber", "Eule", "Gämse", "Igel", "Otter", "Wolf", "Steinbock", "Murmeli"];
const teams = [];
for (const name of TIERE) {
  const t = (await api("/api/team", { method: "POST", body: { name }, headers: { "x-klassencode": "SIMCODE" } })).data;
  await api("/api/team/version", {
    method: "POST",
    headers: { "x-teamcode": t.code },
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
    this.rollen = { frager: 0, zeuge: 0 };
    this.ws = null;
    this.rolle = null;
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
      else this.rollen[msg.rolle] += 1;
      this.rolle = msg.rolle;
      this.chatAktiv = true;
      this.chatten(msg.msLeft);
      if (this.plan && msg.rolle === "frager" && !this.plan.done) {
        this.plan.done = true;
        setTimeout(async () => {
          this.trennen();
          if (this.plan.wiederNachMs != null) {
            await sleep(this.plan.wiederNachMs);
            await this.verbinden();
          }
        }, this.plan.trennenNachMs);
      }
    } else if (msg.t === "nachricht" && msg.von === "gegenueber" && this.rolle === "zeuge" && this.chatAktiv) {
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
    } else if (["aufloesung", "ergebnis", "abgebrochen", "warten"].includes(msg.t)) {
      this.chatAktiv = false;
    }
  }
  async chatten(msLeft) {
    if (this.rolle !== "frager") return;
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
    headers: { "x-teamcode": t.code },
    body: { felder: { persona: `Du bist ein ${t.name}-Fan, 17, Wiedikon.`, ton: "ganz kurz, tippfehler", nutzer: "Klasse", umfang: "Alltag" } },
  });
}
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
if (eigenerBot) fehler.push(`${eigenerBot}× mit dem eigenen Bot verbunden`);
if (aufGesperrt) fehler.push(`${aufGesperrt}× mit dem gesperrten Bot verbunden`);
const anteil = mensch / (mensch + bot);
if (anteil < 0.4 || anteil > 0.6) fehler.push(`Menschenanteil ${anteil.toFixed(2)} ausserhalb 0.4–0.6`);

const dabei = schueler.filter((s) => s !== schueler[8]);
const ohneZeuge = dabei.filter((s) => s.rollen.zeuge === 0).map((s) => s.nr);
const ohneFrager = dabei.filter((s) => s.rollen.frager === 0).map((s) => s.nr);
if (ohneZeuge.length) fehler.push(`nie Zeug*in: ${ohneZeuge.join(", ")}`);
if (ohneFrager.length) fehler.push(`nie fragend: ${ohneFrager.join(", ")}`);

if (schueler[3].wiederAufgenommen < 1) fehler.push("Schüler 3: Gespräch nach dem Wiederverbinden nicht fortgesetzt");
const s8 = ende.gespraeche.filter((g) => g.status === "abgebrochen");
if (s8.length < 1) fehler.push("kein abgebrochenes Gespräch, obwohl Schüler 8 die Verbindung verlor");
const partnerInfo = schueler.some((s) => s !== schueler[8] && s.log.some((m) => m.t === "abgebrochen" && m.grund === "verbindung"));
const offen = ende.gespraeche.filter((g) => g.status === "laeuft" || g.status === "urteil");
if (offen.length) fehler.push(`${offen.length} Gespräche nach Rundenende noch offen`);
const fertig = ende.gespraeche.filter((g) => g.status === "fertig");
if (fertig.some((g) => !g.begruendung)) fehler.push("fertiges Gespräch ohne Begründung");

const teamStat = (await api("/api/team", { headers: { "x-teamcode": teams[0].code } })).data.statistik;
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
  fragende: { mitMensch: mensch, mitBot: bot, anteilMensch: Number(anteil.toFixed(3)) },
  eigenerBot,
  gesperrterBot: aufGesperrt,
  rollen: Object.fromEntries(dabei.map((s) => [s.nr, s.rollen])),
  wiederverbunden: schueler[3].wiederAufgenommen,
  partnerUeberAbbruchInformiert: partnerInfo,
  botsProRunde: proBot,
  menschenFuerBotGehalten: report.menschen,
  kosten: ende.sitzung.kosten,
  ereignisse,
  fehler,
};
writeFileSync(path.join(here, `ergebnisse-simulation-${Date.now()}.json`), JSON.stringify(ergebnis, null, 2));

console.log(`Simulation (${ergebnis.modus}, Zeitfaktor ${FAKTOR})`);
console.log(`  SuS: Runde 1 ${ergebnis.sus.runde1}, Runde 2 ${ergebnis.sus.runde2}`);
console.log(`  Gespräche: ${ergebnis.gespraeche.total} (fertig ${fertig.length}, abgebrochen ${s8.length})`);
console.log(`  Fragende: ${mensch} mit Mensch, ${bot} mit Bot → ${(anteil * 100).toFixed(1)} % Menschen`);
console.log(`  Eigener Bot: ${eigenerBot}×, gesperrter Bot in Runde 2: ${aufGesperrt}×`);
console.log(`  Rollen pro Person (fragend/Zeug*in): ${dabei.map((s) => `${s.rollen.frager}/${s.rollen.zeuge}`).join(" ")}`);
console.log(`  Wiederverbunden und fortgesetzt: ${schueler[3].wiederAufgenommen}×, Partner über Abbruch informiert: ${partnerInfo}`);
console.log(`  Bots: ${proBot.join(", ")}`);
console.log(`  Kosten: ${ende.sitzung.kosten.toFixed(4)} USD`);
for (const e of ereignisse) console.log(`  · ${e}`);
console.log(fehler.length ? `FEHLER:\n  - ${fehler.join("\n  - ")}` : "Alle Prüfungen bestanden.");

for (const s of schueler) s.trennen();
server.kill();
process.exit(fehler.length ? 1 : 0);

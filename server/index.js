// Mänschlich (Mensch oder Maschine?) – Server: liefert die Seiten aus, beantwortet /api/* und /ws.
// Es werden keine Inhalte geloggt. Inhalte liegen nur in der Datenbank und werden mit der
// Sitzung gelöscht (spätestens nach AUFBEWAHRUNG_TAGE).

import path from "node:path";
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";

import { config } from "./config.js";
import { store } from "./db.js";
import { getLive, dropLive, recordUsage, send } from "./sitzung.js";
import { askBot } from "./bot.js";
import { coachTips } from "./coach.js";
import { checkPrompt } from "./regelcheck.js";
import { cleanFields, composePrompt } from "./prompt.js";
import { cleanMessage, isOffensive } from "./filter.js";
import { bubblePlan, cleanTempo, tempoOf, describeTempo } from "./tippen.js";
import { teamStats, sessionReport } from "./auswertung.js";
import { check, checkSimple, globalChecks, spacing, MINUTE, HOUR, DAY } from "./limits.js";

const here = path.dirname(fileURLToPath(import.meta.url));

const app = Fastify({
  trustProxy: true, // hinter Nginx Proxy Manager
  bodyLimit: 16 * 1024,
  logger: {
    level: process.env.NODE_ENV === "production" ? "warn" : "info",
    serializers: {
      req: (req) => ({ method: req.method, url: req.url.split("?")[0] }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  },
});

// ---------- Hilfsfunktionen ----------

const PID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newId = () => randomBytes(9).toString("base64url");

function teamCode() {
  let s = "";
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

function normCode(raw) {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

function sameSecret(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function klasseFrom(request) {
  const code = normCode(request.headers["x-klassencode"]);
  return code ? (config.classCodes.get(code) ?? null) : null;
}

function requireSession(request, reply) {
  const klasse = klasseFrom(request);
  if (!klasse) {
    reply.code(401).send({ error: "klassencode" });
    return null;
  }
  const session = store.openSessionOfClass(klasse);
  if (!session) {
    reply.code(409).send({ error: "keine-sitzung" });
    return null;
  }
  return session;
}

/** Team über den Team-Code; die Sitzung muss noch existieren (nicht gelöscht). */
function requireTeam(request, reply) {
  const team = store.teamByCode(normCode(request.headers["x-teamcode"]).replace(/^(.{4})(.{4})$/, "$1-$2"));
  if (!team) {
    reply.code(401).send({ error: "teamcode" });
    return null;
  }
  return { team, session: store.session(team.sitzung_id) };
}

/** Darf dieses Gerät den Prompt ändern? (Bearbeitungs-Schlüssel des Teams) */
function canEdit(request, team) {
  const key = String(request.headers["x-teamschluessel"] ?? "");
  return Boolean(team.schluessel && key && sameSecret(key, team.schluessel));
}

function requireTeacher(request, reply) {
  const code = String(request.headers["x-lehrercode"] ?? "");
  if (!config.teacherCode || !sameSecret(code, config.teacherCode)) {
    reply.code(401).send({ error: "lehrercode" });
    return false;
  }
  return true;
}

function cost(s) {
  const p = config.price;
  return (s.in_tok * p.input + s.out_tok * p.output + s.cw_tok * p.cacheWrite + s.cr_tok * p.cacheRead) / 1e6;
}

const PHASES = ["bauen", "runde", "ueberarbeiten", "auswertung"];

/** Urteile eines Gesprächs: A (bei Bot-Gesprächen die einzige Person) und bei Mensch-Paaren B. */
function urteileVon(c) {
  return [
    c.urteil ? { wer: "A", urteil: c.urteil, sicher: Boolean(c.sicher), begruendung: c.begruendung } : null,
    c.urteil_b ? { wer: "B", urteil: c.urteil_b, sicher: Boolean(c.sicher_b), begruendung: c.begruendung_b } : null,
  ].filter(Boolean);
}

// ---------- Sicherheits-Header ----------

app.addHook("onSend", async (_request, reply, payload) => {
  reply.header(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
  return payload;
});

// ---------- API: SuS ----------

app.get("/api/health", async () => ({ ok: true }));

app.post("/api/login", async (request, reply) => {
  if (!checkSimple(`login:${request.ip}`, config.limits.loginPerMinute)) {
    return reply.code(429).send({ error: "limit" });
  }
  const klasse = config.classCodes.get(normCode(request.body?.code));
  if (!klasse) return reply.code(401).send({ error: "klassencode" });
  return { ok: true, klasse };
});

app.get("/api/sitzung", async (request, reply) => {
  const klasse = klasseFrom(request);
  if (!klasse) return reply.code(401).send({ error: "klassencode" });
  const s = store.openSessionOfClass(klasse);
  if (!s) return { klasse, sitzung: null };
  return {
    klasse,
    sitzung: { phase: s.phase, runde: s.runde },
    teams: store.teamsOfSession(s.id).map((t) => ({ id: t.id, name: t.name })),
  };
});

app.post("/api/team", async (request, reply) => {
  const s = requireSession(request, reply);
  if (!s) return;
  if (!["bauen", "ueberarbeiten"].includes(s.phase)) return reply.code(409).send({ error: "phase" });
  const name = cleanMessage(request.body?.name, config.maxTeamName).replace(/\n/g, " ");
  if (name.length < 2) return reply.code(400).send({ error: "name" });
  if (isOffensive(name)) return reply.code(400).send({ error: "name-filter" });
  if (store.teamNameTaken(s.id, name)) return reply.code(409).send({ error: "name-vergeben" });
  if (store.countTeams(s.id) >= config.limits.teamsPerSession) return reply.code(429).send({ error: "zu-viele-teams" });
  let code;
  do code = teamCode();
  while (store.teamByCode(code));
  // Nur das Gerät, das das Team gründet, bekommt den Bearbeitungs-Schlüssel.
  const team = store.createTeam(newId(), s.id, name, code, randomBytes(18).toString("base64url"));
  return { id: team.id, code: team.code, name: team.name, schluessel: team.schluessel };
});

function teamView(team, session, darfBearbeiten) {
  const versions = store.versionsOfTeam(team.id);
  const inRound = session.phase === "runde";
  return {
    id: team.id,
    name: team.name,
    code: team.code,
    klasse: session.klasse,
    phase: session.phase,
    runde: session.runde,
    gesperrt: Boolean(team.gesperrt),
    darfBearbeiten,
    bearbeitungFrei: !team.schluessel,
    loeschenAb: session.loeschen_ab,
    versionen: versions.map((v) => ({
      nr: v.nr, felder: JSON.parse(v.felder), prompt: v.prompt, tempo: tempoOf(v), erstellt: v.erstellt,
      pruefung: parseCheck(v),
    })),
    // Während einer Runde keine Statistik: Die Teammitglieder spielen gerade selbst mit.
    statistik: inRound ? null : teamStats(team.id),
    rundeStartIn: inRound ? getLive(session.id).startIn() : 0,
    maxPrompt: config.maxPromptChars,
  };
}

app.get("/api/team", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  return teamView(t.team, t.session, canEdit(request, t.team));
});

// Ist die Bearbeitung frei (Lehrperson hat freigegeben, oder altes Team), kann ein Gerät sie übernehmen.
app.post("/api/team/bearbeiten", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  if (!checkSimple(`claim:${t.team.id}`, 10)) return reply.code(429).send({ error: "limit" });
  const key = randomBytes(18).toString("base64url");
  if (!store.claimKey(t.team.id, key)) return reply.code(409).send({ error: "vergeben" });
  return { schluessel: key };
});

app.post("/api/team/version", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  if (t.session.phase === "runde") return reply.code(409).send({ error: "runde" });
  if (!canEdit(request, t.team)) return reply.code(403).send({ error: "nur-lesen" });
  if (!checkSimple(`save:${t.team.id}`, 20)) return reply.code(429).send({ error: "limit" });
  const fields = cleanFields(request.body?.felder);
  const prompt = composePrompt(fields);
  if (prompt.length < 10) return reply.code(400).send({ error: "leer" });
  if (prompt.length > config.maxPromptChars) return reply.code(400).send({ error: "zu-lang" });
  const tempo = cleanTempo(request.body?.tempo);
  const last = store.latestVersion(t.team.id);
  const samePrompt = last?.prompt === prompt;
  if (samePrompt && JSON.stringify(tempoOf(last)) === JSON.stringify(tempo)) return { nr: last.nr, unveraendert: true };
  // Nur das Tempo geändert: Der Regel-Check der letzten Version gilt weiter.
  const v = store.addVersion(t.team.id, fields, prompt, tempo, samePrompt ? last.pruefung : null);
  testChats.delete(t.team.id); // neue Version = neuer Testchat
  if (!v.pruefung) regelCheck(t.session.id, v);
  return { nr: v.nr };
});

/** Prüft eine neue Version im Hintergrund; das Ergebnis holt die Team-Seite ab. */
function regelCheck(sessionId, version) {
  if (check(globalChecks(config.limits))) {
    store.setCheck(version.id, { status: "fehler" });
    return;
  }
  checkPrompt(version.prompt)
    .then((r) => {
      recordUsage(sessionId, r.usage);
      store.setCheck(version.id, { status: r.status, hinweise: r.hinweise ?? [] });
    })
    .catch(() => store.setCheck(version.id, { status: "fehler" }));
}

const parseCheck = (v) => (v.pruefung ? JSON.parse(v.pruefung) : null);

// ---------- Testchat und Übungsmodus (der Browser zeigt das Tippen an) ----------

const testChats = new Map(); // teamId -> { msgs, touched }
const practice = new Map(); // id -> { ... }

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of testChats) if (now - v.touched > HOUR) testChats.delete(k);
  for (const [k, v] of practice) if (now - v.touched > 15 * MINUTE) practice.delete(k);
}, 5 * MINUTE).unref();

async function botTurn(sessionId, prompt, tempo, msgs, text, limitKeys) {
  const limited = check([...limitKeys, ...globalChecks(config.limits)]);
  if (limited) return { error: "limit", art: limited };
  msgs.push({ von: "f", text });
  const started = Date.now();
  const answer = await askBot(prompt, msgs);
  recordUsage(sessionId, answer.usage);
  const plan = bubblePlan(answer.text, text, Date.now() - started, Math.random, tempo);
  for (const step of plan) msgs.push({ von: "g", text: step.text });
  return { antworten: plan, art: answer.kind };
}

app.post("/api/team/test", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  if (t.session.phase === "runde") return reply.code(409).send({ error: "runde" });
  if (t.team.gesperrt) return reply.code(403).send({ error: "gesperrt" });
  const v = store.latestVersion(t.team.id);
  if (!v) return reply.code(409).send({ error: "keine-version" });
  const text = cleanMessage(request.body?.text, config.maxChatChars);
  if (!text) return reply.code(400).send({ error: "leer" });
  if (isOffensive(text)) return { blockiert: true };
  const chat = testChats.get(t.team.id) ?? { msgs: [], touched: 0 };
  chat.touched = Date.now();
  testChats.set(t.team.id, chat);
  const result = await botTurn(t.session.id, v.prompt, tempoOf(v), chat.msgs, text, [
    [`test:${t.team.id}:m`, MINUTE, config.limits.testPerMinute, "team"],
    [`test:${t.team.id}:h`, HOUR, config.limits.testPerHour, "team"],
  ]);
  if (result.error) return reply.code(429).send(result);
  return { ...result, version: v.nr };
});

app.post("/api/team/test/neu", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  testChats.delete(t.team.id);
  return { ok: true };
});

app.post("/api/team/coach", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  if (t.session.phase === "runde") return reply.code(409).send({ error: "runde" });
  const v = store.latestVersion(t.team.id);
  if (!v) return reply.code(409).send({ error: "keine-version" });
  const wait = spacing(`coach:${t.team.id}`, config.limits.coachIntervalSec * 1000);
  if (wait) return reply.code(429).send({ error: "warten", sekunden: wait });
  if (check([[`coach:${t.team.id}:d`, DAY, config.limits.coachPerDay, "team"], ...globalChecks(config.limits)])) {
    return reply.code(429).send({ error: "limit" });
  }
  const stats = teamStats(t.team.id);
  // Bevorzugt Verläufe, in denen der Bot erkannt wurde: Daraus lernt man am meisten.
  const transcripts = [...stats.verlaeufe]
    .sort((a, b) => Number(a.urteil === "mensch") - Number(b.urteil === "mensch") || b.runde - a.runde)
    .slice(0, 3)
    .map((c) => ({ urteil: c.urteil === "mensch" ? "für Mensch gehalten" : "als Bot erkannt", msgs: c.nachrichten }));
  const result = await coachTips(v.prompt, describeTempo(tempoOf(v)), stats.urteile.slice(-25), transcripts);
  recordUsage(t.session.id, result.usage);
  if (!result.ok) return reply.code(502).send({ error: "coach" });
  return { tipps: result.tipps, version: v.nr };
});

app.post("/api/uebung/start", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  if (t.session.phase === "runde") return reply.code(409).send({ error: "runde" });
  const candidates = store
    .teamsOfSession(t.session.id)
    .filter((x) => x.id !== t.team.id && !x.gesperrt)
    .map((x) => ({ team: x, version: store.latestVersion(x.id) }))
    .filter((x) => x.version);
  if (candidates.length === 0) return reply.code(409).send({ error: "keine-bots" });
  const pick = candidates[randomInt(candidates.length)];
  const id = newId();
  const ms = Math.round(store.session(t.session.id).chat_sekunden * 1000 * config.timeScale);
  practice.set(id, {
    owner: t.team.id, sessionId: t.session.id, teamName: pick.team.name, versionNr: pick.version.nr,
    prompt: pick.version.prompt, tempo: tempoOf(pick.version), msgs: [], endsAt: Date.now() + ms, touched: Date.now(),
  });
  return { id, msLeft: ms };
});

app.post("/api/uebung/nachricht", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  const game = practice.get(String(request.body?.id ?? ""));
  if (!game || game.owner !== t.team.id) return reply.code(404).send({ error: "uebung" });
  if (Date.now() > game.endsAt + 2000) return reply.code(409).send({ error: "zeit" });
  const text = cleanMessage(request.body?.text, config.maxChatChars);
  if (!text) return reply.code(400).send({ error: "leer" });
  if (isOffensive(text)) return { blockiert: true };
  game.touched = Date.now();
  const result = await botTurn(game.sessionId, game.prompt, game.tempo, game.msgs, text, [
    [`uebung:${t.team.id}:m`, MINUTE, config.limits.chatPerMinute, "team"],
    [`test:${t.team.id}:h`, HOUR, config.limits.testPerHour, "team"],
  ]);
  if (result.error) return reply.code(429).send(result);
  return result;
});

app.post("/api/uebung/ende", async (request, reply) => {
  const t = requireTeam(request, reply);
  if (!t) return;
  const id = String(request.body?.id ?? "");
  const game = practice.get(id);
  if (!game || game.owner !== t.team.id) return reply.code(404).send({ error: "uebung" });
  practice.delete(id);
  return { team: game.teamName, version: game.versionNr };
});

// ---------- API: Lehrperson ----------

app.post("/api/lehrer/login", async (request, reply) => {
  if (!checkSimple(`lehrer:${request.ip}`, 10)) return reply.code(429).send({ error: "limit" });
  if (!config.teacherCode || !sameSecret(String(request.body?.code ?? ""), config.teacherCode)) {
    return reply.code(401).send({ error: "lehrercode" });
  }
  return { ok: true };
});

/** Klassencodes einer Klasse (nur für die Lehrperson, damit sie ihn an die Tafel schreiben kann). */
const codesVon = (klasse) => [...config.classCodes].filter(([, k]) => k === klasse).map(([code]) => code);

app.get("/api/lehrer/sitzungen", async (request, reply) => {
  if (!requireTeacher(request, reply)) return;
  const all = store.sessions();
  const klassen = [...new Set(config.classCodes.values())];
  return {
    klassen,
    klassencodes: Object.fromEntries(klassen.map((k) => [k, codesVon(k)])),
    sitzungen: all.map((s) => ({
      id: s.id, klasse: s.klasse, erstellt: s.erstellt, loeschenAb: s.loeschen_ab, phase: s.phase,
      runde: s.runde, teams: store.countTeams(s.id), kosten: cost(s),
    })),
  };
});

app.post("/api/lehrer/sitzung", async (request, reply) => {
  if (!requireTeacher(request, reply)) return;
  const klasse = String(request.body?.klasse ?? "");
  if (![...config.classCodes.values()].includes(klasse)) return reply.code(400).send({ error: "klasse" });
  const open = store.openSessionOfClass(klasse);
  if (open) return { id: open.id, bestehend: true };
  const s = store.createSession(newId(), klasse, config.timing.chatSeconds);
  return { id: s.id };
});

function sessionFor(request, reply) {
  if (!requireTeacher(request, reply)) return null;
  const s = store.session(String(request.params?.id ?? request.body?.sitzung ?? ""));
  if (!s) {
    reply.code(404).send({ error: "sitzung" });
    return null;
  }
  return s;
}

app.get("/api/lehrer/sitzung/:id", async (request, reply) => {
  const s = sessionFor(request, reply);
  if (!s) return;
  const live = getLive(s.id);
  const teams = store.teamsOfSession(s.id).map((t) => {
    const versions = store.versionsOfTeam(t.id);
    const stats = teamStats(t.id, { withTranscripts: false });
    return {
      id: t.id, name: t.name, gesperrt: Boolean(t.gesperrt), bearbeitungFrei: !t.schluessel,
      versionen: versions.map((v) => ({ nr: v.nr, prompt: v.prompt, tempo: describeTempo(tempoOf(v)), pruefung: parseCheck(v) })),
      gespraeche: stats.total.gespraeche, menschGehalten: stats.total.menschGehalten,
    };
  });
  const convs = store.convsOfSession(s.id).slice(0, 300).map((c) => ({
    id: c.id, runde: c.runde, takt: c.takt, art: c.art, team: c.team_name, version: c.version_nr,
    status: c.status, anzahl: c.anzahl, beamer: Boolean(c.beamer), urteile: urteileVon(c),
  }));
  return {
    sitzung: {
      id: s.id, klasse: s.klasse, klassencodes: codesVon(s.klasse), phase: s.phase, runde: s.runde, chatSekunden: s.chat_sekunden,
      botAnteil: s.bot_anteil, erstellt: s.erstellt, loeschenAb: s.loeschen_ab, kosten: cost(s), aufrufe: s.aufrufe,
    },
    live: live.snapshot(),
    teams,
    gespraeche: convs,
    zeiten: { urteil: config.timing.verdictSeconds, aufloesung: config.timing.revealSeconds },
  };
});

app.post("/api/lehrer/phase", async (request, reply) => {
  const s = sessionFor(request, reply);
  if (!s) return;
  const target = String(request.body?.phase ?? "");
  if (!PHASES.includes(target)) return reply.code(400).send({ error: "phase" });
  if (s.phase === "beendet") return reply.code(409).send({ error: "beendet" });
  const live = getLive(s.id);
  if (target === "runde") {
    if (s.phase === "runde") return reply.code(409).send({ error: "laeuft" });
    store.setPhase(s.id, "runde", s.runde + 1);
    live.startRound();
    return { phase: "runde", runde: s.runde + 1 };
  }
  if (s.phase === "runde") {
    const now = live.endRound(target, request.body?.sofort === true);
    if (!now) return { phase: "runde", wartet: target };
  }
  store.setPhase(s.id, target, s.runde);
  live.announcePhase();
  return { phase: target };
});

app.post("/api/lehrer/einstellungen", async (request, reply) => {
  const s = sessionFor(request, reply);
  if (!s) return;
  const sec = Number(request.body?.chatSekunden);
  const share = Number(request.body?.botAnteil);
  const chat = [60, 90, 120, 150, 180].includes(sec) ? sec : s.chat_sekunden;
  const bot = [1 / 3, 0.5, 2 / 3].some((x) => Math.abs(x - share) < 0.01) ? share : s.bot_anteil;
  store.setSettings(s.id, chat, bot);
  return { chatSekunden: chat, botAnteil: bot };
});

app.post("/api/lehrer/sperren", async (request, reply) => {
  if (!requireTeacher(request, reply)) return;
  const team = store.team(String(request.body?.team ?? ""));
  if (!team) return reply.code(404).send({ error: "team" });
  store.setLocked(team.id, request.body?.gesperrt === true);
  return { ok: true };
});

// Bearbeitung freigeben: Danach kann ein anderes Gerät des Teams sie übernehmen.
app.post("/api/lehrer/freigeben", async (request, reply) => {
  if (!requireTeacher(request, reply)) return;
  const team = store.team(String(request.body?.team ?? ""));
  if (!team) return reply.code(404).send({ error: "team" });
  store.setKey(team.id, null);
  return { ok: true };
});

app.get("/api/lehrer/gespraech/:id", async (request, reply) => {
  if (!requireTeacher(request, reply)) return;
  const c = store.conv(String(request.params.id));
  if (!c) return reply.code(404).send({ error: "gespraech" });
  return {
    art: c.art, status: c.status, urteile: urteileVon(c),
    team: c.team_id ? store.team(c.team_id)?.name : null,
    nachrichten: store.msgs(c.id).map((m) => ({ von: m.von, text: m.text })),
  };
});

app.post("/api/lehrer/beamer", async (request, reply) => {
  if (!requireTeacher(request, reply)) return;
  const c = store.conv(String(request.body?.id ?? ""));
  if (!c) return reply.code(404).send({ error: "gespraech" });
  store.setBeamer(c.id, request.body?.an === true);
  return { ok: true };
});

app.get("/api/lehrer/auswertung/:id", async (request, reply) => {
  const s = sessionFor(request, reply);
  if (!s) return;
  return { klasse: s.klasse, runde: s.runde, ...sessionReport(s.id) };
});

app.post("/api/lehrer/beenden", async (request, reply) => {
  const s = sessionFor(request, reply);
  if (!s) return;
  const live = getLive(s.id);
  live.endRound("beendet", true);
  store.setPhase(s.id, "beendet", s.runde);
  dropLive(s.id);
  return { ok: true, loeschenAb: s.loeschen_ab };
});

app.post("/api/lehrer/loeschen", async (request, reply) => {
  const s = sessionFor(request, reply);
  if (!s) return;
  dropLive(s.id);
  for (const t of store.teamsOfSession(s.id)) testChats.delete(t.id);
  for (const [k, g] of practice) if (g.sessionId === s.id) practice.delete(k);
  store.deleteSession(s.id);
  return { ok: true };
});

// ---------- WebSocket (SuS in den Runden) ----------

await app.register(fastifyWebsocket, { options: { maxPayload: 4096 } });

app.register(async (scope) => {
  scope.get("/ws", { websocket: true }, (socket) => {
    let live = null;
    let person = null;
    socket.isAlive = true;
    socket.on("pong", () => {
      socket.isAlive = true;
    });
    const helloTimer = setTimeout(() => {
      if (!person) socket.close();
    }, 10_000);

    socket.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!person) {
        if (msg?.t !== "hallo") return;
        const klasse = config.classCodes.get(normCode(msg.klassencode));
        const pid = String(msg.pid ?? "");
        if (!klasse || !PID_RE.test(pid)) {
          send(socket, { t: "fehler", grund: "klassencode" });
          return socket.close();
        }
        const s = store.openSessionOfClass(klasse);
        if (!s) {
          send(socket, { t: "phase", phase: "keine" });
          return socket.close();
        }
        const team = msg.teamId ? store.team(String(msg.teamId)) : null;
        live = getLive(s.id);
        clearTimeout(helloTimer);
        person = live.join(socket, pid, team && team.sitzung_id === s.id ? team.id : null);
        return;
      }
      if (msg?.t === "nachricht") live.message(person, msg.text);
      else if (msg?.t === "tippt") {
        if (checkSimple(`tippt:${person.id}`, 60)) live.typing(person);
      } else if (msg?.t === "urteil") live.verdict(person, msg);
      else if (msg?.t === "team") {
        const team = msg.teamId ? store.team(String(msg.teamId)) : null;
        live.setTeam(person, team && team.sitzung_id === live.sessionId ? team.id : null);
      }
    });

    socket.on("close", () => {
      clearTimeout(helloTimer);
      if (live && person) live.leave(person, socket);
    });
  });
});

// Tote Verbindungen (Handy im Standby) erkennen.
setInterval(() => {
  for (const ws of app.websocketServer?.clients ?? []) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* egal */
    }
  }
}, 15_000).unref();

// ---------- Seiten ----------

app.get("/team", (_request, reply) => reply.sendFile("team.html"));
app.get("/lehrer", (_request, reply) => reply.sendFile("lehrer.html"));
app.get("/datenschutz", (_request, reply) => reply.sendFile("datenschutz.html"));

await app.register(fastifyStatic, {
  root: path.join(here, "..", "public"),
  index: "index.html",
  maxAge: 0, // immer neu prüfen (ETag), damit Updates sofort ankommen
});

app.setNotFoundHandler((request, reply) => {
  if (request.url.startsWith("/api/")) return reply.code(404).send({ error: "unbekannt" });
  return reply.code(404).type("text/html").sendFile("index.html");
});

// ---------- Aufräumen und Start ----------

store.abortRunning(); // Gespräche, die bei einem Neustart liefen, zählen nicht.

function purge() {
  for (const id of store.expiredSessions(Date.now())) {
    dropLive(id);
    store.deleteSession(id);
  }
}
purge();
setInterval(purge, HOUR).unref();

// Ein Fehler in einem einzelnen Gespräch soll nie den ganzen Server stoppen.
process.on("unhandledRejection", (err) => app.log.error(`Unbehandelter Fehler: ${err?.message ?? err}`));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}

if (config.botMode === "echt" && !config.apiKeySet) app.log.warn("ANTHROPIC_API_KEY fehlt – die Bots antworten nur «internet spinnt».");
if (config.botMode !== "echt") app.log.warn(`BOT_MODE=${config.botMode}: Bots antworten ohne API (nur für Tests).`);
if (config.classCodes.size === 0) app.log.warn("CLASS_CODES ist leer – niemand kann sich anmelden.");
if (!config.teacherCode) app.log.warn("LEHRER_CODE ist leer – /lehrer ist gesperrt.");

await app.listen({ host: "0.0.0.0", port: config.port });

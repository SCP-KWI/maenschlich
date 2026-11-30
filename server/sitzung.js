// Live-Ablauf einer Sitzung: Takte (Einteilen → Chat → Urteil → Auflösung), WebSocket der SuS,
// Bot-Antworten mit menschlichem Tempo. Der Zustand liegt im Arbeitsspeicher; Gespräche,
// Nachrichten und Urteile werden sofort in die Datenbank geschrieben.
//
// Alle chatten und alle raten. Ein Gespräch hat Person A und als Gegenüber entweder Person B
// (Mensch-Paar, beide raten) oder einen Bot (A rät). In der Datenbank heissen Nachrichten von A
// «f», Nachrichten von B oder vom Bot «g»; das Urteil von A steht in urteil, das von B in urteil_b.

import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { store } from "./db.js";
import { matchTakt } from "./matching.js";
import { askBot } from "./bot.js";
import { bubblePlan, tempoOf } from "./tippen.js";
import { cleanMessage, isOffensive } from "./filter.js";
import { check, globalChecks, MINUTE } from "./limits.js";

const scale = (s) => Math.round(s * 1000 * config.timeScale);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newId = () => randomBytes(9).toString("base64url");

/** @type {Map<string, Live>} */
const lives = new Map();

export function getLive(sessionId) {
  let live = lives.get(sessionId);
  if (!live) {
    live = new Live(sessionId);
    lives.set(sessionId, live);
  }
  return live;
}

export function dropLive(sessionId) {
  const live = lives.get(sessionId);
  if (!live) return;
  live.shutdown("geloescht");
  lives.delete(sessionId);
}

export function recordUsage(sessionId, usage) {
  if (usage) store.addTokens(sessionId, usage);
}

/** Welche Seite eines Gesprächs ist diese Person: "a", "b" oder null. */
function seite(conv, pid) {
  if (conv.a === pid) return "a";
  if (conv.b === pid) return "b";
  return null;
}
const andere = (s) => (s === "a" ? "b" : "a");

class Live {
  constructor(sessionId) {
    this.sessionId = sessionId;
    /** @type {Map<string, any>} pid -> Person */
    this.people = new Map();
    /** @type {Map<string, any>} convId -> Gespräch */
    this.convs = new Map();
    this.takt = null; // { nr, phase, endsAt, convIds }
    this.taktNr = 0;
    this.timer = null;
    this.stopAfterTakt = null; // Zielphase, wenn die Runde nach dem Takt enden soll
    this.frozen = new Map(); // teamId -> versionId (eingefroren zu Rundenbeginn)
    this.firstTaktAt = 0;
  }

  session() {
    return store.session(this.sessionId);
  }

  // ---------- Verbindungen ----------

  join(ws, pid, teamId) {
    let p = this.people.get(pid);
    if (!p) {
      p = { id: pid, teamId, ws: null, connected: false, gespraeche: 0, mitMensch: 0,
            partner: new Set(), bots: new Set(), conv: null, lostAt: 0 };
      this.people.set(pid, p);
    }
    if (p.ws && p.ws !== ws) {
      send(p.ws, { t: "ersetzt" });
      try { p.ws.close(); } catch { /* egal */ }
    }
    if (!p.conv) p.teamId = teamId;
    p.ws = ws;
    p.connected = true;
    p.lostAt = 0;
    this.sendState(p);
    this.ensureLoop();
    return p;
  }

  leave(p, ws) {
    if (p.ws !== ws) return; // schon ersetzt
    p.ws = null;
    p.connected = false;
    p.lostAt = Date.now();
    const conv = p.conv && this.convs.get(p.conv);
    if (conv && conv.status === "chat") {
      setTimeout(() => {
        if (!p.connected && conv.status === "chat") this.abort(conv, "verbindung");
      }, scale(config.timing.graceSeconds)).unref?.();
    }
  }

  setTeam(p, teamId) {
    if (!p.conv) p.teamId = teamId;
  }

  broadcast(msg) {
    for (const p of this.people.values()) if (p.connected) send(p.ws, msg);
  }

  /** Schickt einer (wieder) verbundenen Person, wo sie gerade steht. */
  sendState(p) {
    const s = this.session();
    if (!s) return send(p.ws, { t: "ende", grund: "geloescht" });
    send(p.ws, { t: "phase", phase: s.phase, runde: s.runde });
    if (s.phase !== "runde") return;
    const conv = p.conv && this.convs.get(p.conv);
    if (!conv || !this.takt) {
      send(p.ws, { t: "warten", grund: this.takt ? "naechster" : "start", msLeft: this.msUntilNextTakt() });
      return;
    }
    const ich = seite(conv, p.id);
    const meins = ich === "a" ? "f" : "g";
    const left = Math.max(0, this.takt.endsAt - Date.now());
    if (conv.status === "chat") {
      send(p.ws, {
        t: "gespraech", fortsetzung: true, msLeft: left,
        verlauf: conv.msgs.map((m) => ({ von: m.von === meins ? "ich" : "gegenueber", text: m.text })),
      });
    } else if (conv.status === "urteil" && !conv.verdicts[ich]) {
      send(p.ws, { t: "urteil", msLeft: left });
    } else {
      this.sendOutcome(conv, ich);
    }
  }

  msUntilNextTakt() {
    if (!this.takt) {
      const left = this.firstTaktAt - Date.now();
      return left > 0 ? left : scale(config.timing.startSeconds);
    }
    const t = config.timing;
    const left = Math.max(0, this.takt.endsAt - Date.now());
    if (this.takt.phase === "chat") return left + scale(t.verdictSeconds + t.revealSeconds);
    if (this.takt.phase === "urteil") return left + scale(t.revealSeconds);
    return left;
  }

  // ---------- Phasen ----------

  startRound() {
    this.frozen.clear();
    for (const team of store.teamsOfSession(this.sessionId)) {
      const v = store.latestVersion(team.id);
      if (v) this.frozen.set(team.id, v.id);
    }
    this.stopAfterTakt = null;
    for (const p of this.people.values()) p.bots.clear();
    const s = this.session();
    // Vorlauf: Wer noch auf der Team-Seite ist, wird gewarnt und zur Startseite geholt.
    const lead = scale(config.timing.leadSeconds);
    this.firstTaktAt = Date.now() + lead;
    this.broadcast({ t: "phase", phase: s.phase, runde: s.runde });
    this.broadcast({ t: "warten", grund: "start", msLeft: lead });
    this.schedule(() => this.startTakt(), lead);
  }

  /** Zeit bis zum ersten Gespräch der Runde (0, wenn schon ein Takt läuft). */
  startIn() {
    if (this.takt) return 0;
    return Math.max(0, this.firstTaktAt - Date.now());
  }

  /**
   * Beendet die Runde. Läuft gerade ein Takt, wird er normal zu Ende geführt (oder mit
   * sofort = true abgebrochen). Gibt true zurück, wenn die neue Phase sofort gilt.
   */
  endRound(targetPhase, sofort = false) {
    if (!this.takt) {
      this.clearTimer();
      return true;
    }
    if (sofort) {
      for (const id of this.takt.convIds) {
        const c = this.convs.get(id);
        if (c && (c.status === "chat" || c.status === "urteil")) this.abort(c, "lehrperson");
      }
      this.clearTimer();
      this.finishTakt(false);
      return true;
    }
    this.stopAfterTakt = targetPhase;
    return false;
  }

  /** Phase wurde geändert (nicht Runde): allen mitteilen. */
  announcePhase() {
    const s = this.session();
    this.broadcast({ t: "phase", phase: s.phase, runde: s.runde });
  }

  ensureLoop() {
    const s = this.session();
    if (s?.phase === "runde" && !this.takt && !this.timer) {
      this.schedule(() => this.startTakt(), scale(config.timing.startSeconds));
    }
  }

  schedule(fn, ms) {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  shutdown(grund) {
    this.clearTimer();
    for (const c of this.convs.values()) c.status = "abgebrochen";
    this.broadcast({ t: "ende", grund });
    for (const p of this.people.values()) {
      try { p.ws?.close(); } catch { /* egal */ }
    }
  }

  // ---------- Takt ----------

  /**
   * Bots für den nächsten Takt. Die Zahl ihrer Gespräche in der ganzen Sitzung (ohne
   * abgebrochene, also so, wie die Lehrperson sie sieht) dient dem Ausgleich: Wer weniger hatte,
   * ist zuerst dran.
   */
  availableBots() {
    const teams = store.teamsOfSession(this.sessionId);
    const locked = new Set(teams.filter((t) => t.gesperrt).map((t) => t.id));
    const load = store.botLoad(this.sessionId);
    return [...this.frozen.entries()]
      .filter(([teamId]) => !locked.has(teamId))
      .map(([teamId, versionId]) => ({ teamId, versionId, count: load.get(teamId) ?? 0 }));
  }

  startTakt() {
    const s = this.session();
    if (!s || s.phase !== "runde") return;
    const present = [...this.people.values()].filter((p) => p.connected);
    if (present.length === 0) {
      this.schedule(() => this.startTakt(), scale(2));
      return;
    }
    const plan = matchTakt(present, this.availableBots(), { botShare: s.bot_anteil });
    const chatMs = scale(s.chat_sekunden);
    this.taktNr += 1;
    const takt = { nr: this.taktNr, phase: "chat", endsAt: Date.now() + chatMs, convIds: [] };
    this.takt = takt;

    const create = (art, a, b, teamId) => {
      const versionId = teamId ? this.frozen.get(teamId) : null;
      const version = versionId ? store.version(versionId) : null;
      const conv = {
        id: newId(), art, a: a.id, b: b?.id ?? null, teamId, versionId,
        prompt: version?.prompt ?? null, tempo: tempoOf(version),
        msgs: [], status: "chat", verdicts: { a: null, b: null }, botBusy: false,
      };
      store.createConv(conv.id, this.sessionId, s.runde, takt.nr, art, teamId, versionId);
      this.convs.set(conv.id, conv);
      takt.convIds.push(conv.id);
      for (const p of [a, b].filter(Boolean)) {
        p.conv = conv.id;
        p.gespraeche += 1;
        if (b) p.mitMensch += 1;
        send(p.ws, { t: "gespraech", msLeft: chatMs, verlauf: [] });
      }
      if (b) {
        a.partner.add(b.id);
        b.partner.add(a.id);
      } else {
        a.bots.add(teamId);
        // Schreibt der Mensch nicht innert 5–10 s, beginnt der Bot das Gespräch.
        setTimeout(() => {
          if (conv.status === "chat" && conv.msgs.length === 0) this.botReply(conv);
        }, scale(5 + Math.random() * 5)).unref?.();
      }
    };

    for (const pair of plan.pairs) create("mensch", this.people.get(pair.a), this.people.get(pair.b), null);
    for (const b of plan.botChats) create("bot", this.people.get(b.person), null, b.teamId);
    for (const pid of plan.waiting) {
      send(this.people.get(pid)?.ws, { t: "warten", grund: "aussetzen", msLeft: this.msUntilNextTakt() });
    }
    this.schedule(() => this.endChat(), chatMs);
  }

  /** Menschen eines Gesprächs als [seite, person]. */
  humans(conv) {
    return [["a", this.people.get(conv.a)], ...(conv.b ? [["b", this.people.get(conv.b)]] : [])];
  }

  endChat() {
    const takt = this.takt;
    if (!takt) return;
    const verdictMs = scale(config.timing.verdictSeconds);
    takt.phase = "urteil";
    takt.endsAt = Date.now() + verdictMs;
    for (const id of takt.convIds) {
      const c = this.convs.get(id);
      if (!c || c.status !== "chat") continue;
      if (this.humans(c).some(([, p]) => !p?.connected)) {
        this.abort(c, "verbindung");
        continue;
      }
      c.status = "urteil";
      store.setConvStatus(c.id, "urteil");
      for (const [, p] of this.humans(c)) send(p.ws, { t: "urteil", msLeft: verdictMs });
    }
    if (this.allDecided()) this.endVerdict();
    else this.schedule(() => this.endVerdict(), verdictMs);
  }

  allDecided() {
    return this.takt.convIds.every((id) => {
      const c = this.convs.get(id);
      return !c || c.status === "fertig" || c.status === "abgebrochen";
    });
  }

  verdict(p, data) {
    const conv = p.conv && this.convs.get(p.conv);
    const ich = conv && seite(conv, p.id);
    if (!conv || !ich || conv.status !== "urteil" || conv.verdicts[ich]) {
      return send(p.ws, { t: "fehler", grund: "kein-urteil" });
    }
    const urteil = data?.urteil === "mensch" ? "mensch" : data?.urteil === "bot" ? "bot" : null;
    const begruendung = cleanMessage(data?.begruendung, config.maxReasonChars).replace(/\n/g, " ");
    if (!urteil || begruendung.length < 2) return send(p.ws, { t: "fehler", grund: "urteil-unvollstaendig" });
    if (isOffensive(begruendung)) return send(p.ws, { t: "blockiert", wo: "begruendung" });
    conv.verdicts[ich] = { urteil, sicher: data?.sicher === true, begruendung };
    store.setVerdict(conv.id, ich, urteil, data?.sicher === true, begruendung);
    this.sendOutcome(conv, ich);
    // Das Gegenüber hat schon entschieden? Dann erfährt es jetzt, wofür es gehalten wurde.
    const other = andere(ich);
    if (conv.art === "mensch" && conv.verdicts[other]) {
      send(this.people.get(conv[other])?.ws, { t: "gehalten", gehaltenFuer: urteil });
    }
    if (this.humans(conv).every(([s]) => conv.verdicts[s])) {
      conv.status = "fertig";
      store.setConvStatus(conv.id, "fertig");
    }
    if (this.takt?.phase === "urteil" && this.allDecided()) this.endVerdict();
  }

  /**
   * Auflösung für eine Seite: wer das Gegenüber war, ob das eigene Urteil stimmte und (bei
   * Mensch-Paaren) wofür man selbst gehalten wurde, sobald das Gegenüber entschieden hat.
   */
  sendOutcome(conv, ich) {
    const p = this.people.get(conv[ich]);
    const naechsterIn = this.msUntilNextTakt();
    if (conv.status === "abgebrochen") {
      send(p?.ws, { t: "abgebrochen", grund: conv.abortReason, naechsterIn });
      return;
    }
    const team = conv.teamId ? store.team(conv.teamId) : null;
    const version = conv.versionId ? store.version(conv.versionId)?.nr : null;
    const mein = conv.verdicts[ich];
    const ueberMich = conv.art === "mensch" ? (conv.verdicts[andere(ich)]?.urteil ?? null) : null;
    send(p?.ws, {
      t: "aufloesung", war: conv.art, team: team?.name ?? null, version,
      urteil: mein?.urteil ?? null, richtig: mein ? mein.urteil === conv.art : null,
      gehaltenFuer: ueberMich, gegenueberEntscheidet: conv.art === "mensch" && !ueberMich && conv.status === "urteil",
      naechsterIn,
    });
  }

  endVerdict() {
    const takt = this.takt;
    if (!takt || takt.phase !== "urteil") return;
    for (const id of takt.convIds) {
      const c = this.convs.get(id);
      if (!c || c.status !== "urteil") continue;
      const judged = this.humans(c).filter(([s]) => c.verdicts[s]);
      if (judged.length === 0) {
        this.abort(c, "kein-urteil");
        continue;
      }
      // Mindestens ein Urteil: Das Gespräch zählt. Wer nicht entschieden hat, erfährt trotzdem,
      // wer das Gegenüber war; wer entschieden hat, dass vom Gegenüber kein Urteil kam.
      c.status = "fertig";
      store.setConvStatus(c.id, "fertig");
      for (const [s, p] of this.humans(c)) {
        if (!c.verdicts[s]) this.sendOutcome(c, s);
        else if (c.art === "mensch") send(p?.ws, { t: "gehalten", gehaltenFuer: null });
      }
    }
    takt.phase = "aufloesung";
    const ms = scale(config.timing.revealSeconds);
    takt.endsAt = Date.now() + ms;
    this.schedule(() => this.finishTakt(true), ms);
  }

  finishTakt(continueRound) {
    const takt = this.takt;
    if (takt) {
      for (const id of takt.convIds) {
        const c = this.convs.get(id);
        if (!c) continue;
        for (const pid of [c.a, c.b]) {
          const p = pid && this.people.get(pid);
          if (p && p.conv === c.id) p.conv = null;
        }
        this.convs.delete(id);
      }
    }
    this.takt = null;
    if (this.stopAfterTakt) {
      const target = this.stopAfterTakt;
      this.stopAfterTakt = null;
      const s = this.session();
      store.setPhase(this.sessionId, target, s.runde);
      this.announcePhase();
      return;
    }
    if (continueRound) {
      const s = this.session();
      if (s?.phase === "runde") {
        this.broadcast({ t: "warten", grund: "naechster", msLeft: scale(1) });
        this.schedule(() => this.startTakt(), scale(1));
      }
    }
    // Personen ohne Verbindung, die schon lange weg sind, vergessen (Zähler bleiben sonst ewig).
    for (const [pid, p] of this.people) {
      if (!p.connected && p.lostAt && Date.now() - p.lostAt > 30 * MINUTE) this.people.delete(pid);
    }
  }

  abort(conv, reason) {
    if (conv.status === "abgebrochen" || conv.status === "fertig") return;
    conv.status = "abgebrochen";
    conv.abortReason = reason;
    store.setConvStatus(conv.id, "abgebrochen");
    for (const [s] of this.humans(conv)) this.sendOutcome(conv, s);
  }

  // ---------- Nachrichten ----------

  message(p, raw) {
    const conv = p.conv && this.convs.get(p.conv);
    if (!conv || conv.status !== "chat") return send(p.ws, { t: "fehler", grund: "kein-gespraech" });
    const text = cleanMessage(raw, config.maxChatChars);
    if (!text) return;
    const limited = check([[`p:${p.id}:m`, MINUTE, config.limits.chatPerMinute, "person"]]);
    if (limited) return send(p.ws, { t: "blockiert", wo: "tempo" });
    if (isOffensive(text)) return send(p.ws, { t: "blockiert", wo: "wortfilter" });
    const ich = seite(conv, p.id);
    const von = ich === "a" ? "f" : "g";
    conv.msgs.push({ von, text });
    store.addMsg(conv.id, von, text);
    send(p.ws, { t: "nachricht", von: "ich", text });
    if (conv.art === "mensch") {
      send(this.people.get(conv[andere(ich)])?.ws, { t: "nachricht", von: "gegenueber", text });
    } else {
      this.botReply(conv);
    }
  }

  typing(p) {
    const conv = p.conv && this.convs.get(p.conv);
    if (!conv || conv.status !== "chat" || conv.art !== "mensch") return;
    send(this.people.get(conv[andere(seite(conv, p.id))])?.ws, { t: "tippt" });
  }

  /** Bot antwortet (oder beginnt, wenn noch niemand geschrieben hat). */
  async botReply(conv) {
    if (conv.botBusy) return; // Die laufende Antwort holt neue Nachrichten danach ab.
    conv.botBusy = true;
    try {
      // Kurz warten, falls noch eine zweite Nachricht kommt (Menschen schreiben oft zwei).
      // Die Wartezeit zählt zur Lesezeit (bubblePlan zieht sie ab).
      let started = Date.now();
      await sleep(scale(0.7));
      let opener = conv.msgs.length === 0;
      while (conv.status === "chat" && (opener || conv.msgs.at(-1)?.von === "f")) {
        opener = false;
        const incoming = conv.msgs.slice(conv.msgs.findLastIndex((m) => m.von === "g") + 1).map((m) => m.text).join(" ");
        const limited = check(globalChecks(config.limits));
        const answer = limited
          ? { kind: "error", text: "sorry, muss kurz weg" }
          : await askBot(conv.prompt, conv.msgs);
        recordUsage(this.sessionId, answer.usage);
        if (conv.status !== "chat") return;
        const human = () => this.people.get(conv.a);
        for (const step of bubblePlan(answer.text, incoming, Date.now() - started, Math.random, conv.tempo)) {
          await sleep(step.pauseMs);
          if (conv.status !== "chat") return;
          // «schreibt …» wie bei Menschen: ein Signal jetzt und alle 1.5 s.
          const until = Date.now() + step.typeMs;
          while (Date.now() < until) {
            send(human()?.ws, { t: "tippt" });
            await sleep(Math.min(scale(1.5), until - Date.now()));
            if (conv.status !== "chat") return;
          }
          conv.msgs.push({ von: "g", text: step.text });
          store.addMsg(conv.id, "g", step.text);
          send(human()?.ws, { t: "nachricht", von: "gegenueber", text: step.text });
        }
        started = Date.now();
        if (answer.kind === "error") break; // nicht in einer Schleife weiterversuchen
      }
    } finally {
      conv.botBusy = false;
    }
  }

  // ---------- Für die Lehrperson ----------

  snapshot() {
    const people = [...this.people.values()];
    const takt = this.takt
      ? {
          nr: this.takt.nr,
          phase: this.takt.phase,
          msLeft: Math.max(0, this.takt.endsAt - Date.now()),
          gespraeche: this.takt.convIds.length,
          mitMensch: this.takt.convIds.filter((id) => this.convs.get(id)?.art === "mensch").length,
        }
      : null;
    return {
      verbunden: people.filter((p) => p.connected).length,
      ohneTeam: people.filter((p) => p.connected && !p.teamId).length,
      takt,
      startIn: this.session()?.phase === "runde" ? this.startIn() : 0,
      rundeEndetNachTakt: Boolean(this.stopAfterTakt),
    };
  }
}

export function send(ws, msg) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    /* Verbindung weg */
  }
}

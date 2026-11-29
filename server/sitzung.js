// Live-Ablauf einer Sitzung: Takte (Einteilen → Chat → Urteil → Auflösung), WebSocket der SuS,
// Bot-Antworten mit menschlichem Tempo. Der Zustand liegt im Arbeitsspeicher; Gespräche,
// Nachrichten und Urteile werden sofort in die Datenbank geschrieben.

import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { store } from "./db.js";
import { matchTakt } from "./matching.js";
import { askBot } from "./bot.js";
import { bubblePlan } from "./tippen.js";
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
    this.botLoad = new Map(); // teamId -> Gespräche in dieser Runde
  }

  session() {
    return store.session(this.sessionId);
  }

  // ---------- Verbindungen ----------

  join(ws, pid, teamId) {
    let p = this.people.get(pid);
    if (!p) {
      p = { id: pid, teamId, ws: null, connected: false, zeugeZahl: 0, fragerZahl: 0,
            menschGefragt: 0, partner: new Set(), bots: new Set(), conv: null, lostAt: 0 };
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
    const rolle = conv.frager === p.id ? "frager" : "zeuge";
    if (conv.status === "chat") {
      send(p.ws, {
        t: "gespraech", rolle, fortsetzung: true, msLeft: Math.max(0, this.takt.endsAt - Date.now()),
        verlauf: conv.msgs.map((m) => ({ von: (m.von === "f") === (rolle === "frager") ? "ich" : "gegenueber", text: m.text })),
      });
    } else if (conv.status === "urteil") {
      if (rolle === "frager" && !conv.verdict) send(p.ws, { t: "urteil", msLeft: Math.max(0, this.takt.endsAt - Date.now()) });
      else send(p.ws, { t: "warte-urteil" });
    } else {
      this.sendOutcome(conv, p);
    }
  }

  msUntilNextTakt() {
    if (!this.takt) {
      const left = (this.firstTaktAt ?? 0) - Date.now();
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
    this.botLoad.clear();
    for (const team of store.teamsOfSession(this.sessionId)) {
      const v = store.latestVersion(team.id);
      if (v) this.frozen.set(team.id, v.id);
    }
    this.stopAfterTakt = null;
    for (const p of this.people.values()) {
      p.bots.clear();
    }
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
    return Math.max(0, (this.firstTaktAt ?? 0) - Date.now());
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

  availableBots() {
    const locked = new Set(store.teamsOfSession(this.sessionId).filter((t) => t.gesperrt).map((t) => t.id));
    return [...this.frozen.entries()]
      .filter(([teamId]) => !locked.has(teamId))
      .map(([teamId, versionId]) => ({ teamId, versionId, count: this.botLoad.get(teamId) ?? 0 }));
  }

  startTakt() {
    const s = this.session();
    if (!s || s.phase !== "runde") return;
    const present = [...this.people.values()].filter((p) => p.connected);
    if (present.length === 0) {
      this.schedule(() => this.startTakt(), scale(2));
      return;
    }
    const bots = this.availableBots();
    const plan = matchTakt(present, bots, { botShare: s.bot_anteil });
    const chatMs = scale(s.chat_sekunden);
    this.taktNr += 1;
    const takt = { nr: this.taktNr, phase: "chat", endsAt: Date.now() + chatMs, convIds: [] };
    this.takt = takt;

    const create = (art, frager, zeuge, teamId) => {
      const versionId = teamId ? this.frozen.get(teamId) : null;
      const conv = {
        id: newId(), art, frager: frager.id, zeuge: zeuge?.id ?? null, teamId, versionId,
        prompt: versionId ? store.version(versionId)?.prompt : null,
        msgs: [], status: "chat", verdict: null, botBusy: false,
      };
      store.createConv(conv.id, this.sessionId, s.runde, takt.nr, art, teamId, versionId);
      this.convs.set(conv.id, conv);
      takt.convIds.push(conv.id);
      frager.conv = conv.id;
      frager.fragerZahl += 1;
      if (zeuge) {
        zeuge.conv = conv.id;
        zeuge.zeugeZahl += 1;
        frager.menschGefragt += 1;
        frager.partner.add(zeuge.id);
        zeuge.partner.add(frager.id);
      } else {
        frager.bots.add(teamId);
        this.botLoad.set(teamId, (this.botLoad.get(teamId) ?? 0) + 1);
      }
      send(frager.ws, { t: "gespraech", rolle: "frager", msLeft: chatMs, verlauf: [] });
      if (zeuge) send(zeuge.ws, { t: "gespraech", rolle: "zeuge", msLeft: chatMs, verlauf: [] });
    };

    for (const pair of plan.pairs) create("mensch", this.people.get(pair.frager), this.people.get(pair.zeuge), null);
    for (const b of plan.botChats) create("bot", this.people.get(b.frager), null, b.teamId);
    for (const pid of plan.waiting) {
      send(this.people.get(pid)?.ws, { t: "warten", grund: "aussetzen", msLeft: this.msUntilNextTakt() });
    }
    this.schedule(() => this.endChat(), chatMs);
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
      const f = this.people.get(c.frager);
      const z = c.zeuge && this.people.get(c.zeuge);
      if (!f.connected || (z && !z.connected)) {
        this.abort(c, "verbindung");
        continue;
      }
      c.status = "urteil";
      store.setConvStatus(c.id, "urteil");
      send(f.ws, { t: "urteil", msLeft: verdictMs });
      if (z) send(z.ws, { t: "warte-urteil" });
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
    if (!conv || conv.frager !== p.id || conv.status !== "urteil") return send(p.ws, { t: "fehler", grund: "kein-urteil" });
    const urteil = data?.urteil === "mensch" ? "mensch" : data?.urteil === "bot" ? "bot" : null;
    const begruendung = cleanMessage(data?.begruendung, config.maxReasonChars).replace(/\n/g, " ");
    if (!urteil || begruendung.length < 2) return send(p.ws, { t: "fehler", grund: "urteil-unvollstaendig" });
    if (isOffensive(begruendung)) return send(p.ws, { t: "blockiert", wo: "begruendung" });
    conv.verdict = { urteil, sicher: data?.sicher === true, begruendung };
    store.setVerdict(conv.id, urteil, conv.verdict.sicher, begruendung);
    conv.status = "fertig";
    store.setConvStatus(conv.id, "fertig");
    this.sendOutcome(conv);
    if (this.takt?.phase === "urteil" && this.allDecided()) this.endVerdict();
  }

  /** Auflösung: Fragende erfahren, wer es war; Zeug*innen nur, wofür sie gehalten wurden. */
  sendOutcome(conv, only = null) {
    const f = this.people.get(conv.frager);
    const z = conv.zeuge && this.people.get(conv.zeuge);
    const naechsterIn = this.msUntilNextTakt();
    if (conv.status === "abgebrochen") {
      if (!only || only === f) send(f?.ws, { t: "abgebrochen", grund: conv.abortReason, naechsterIn });
      if (z && (!only || only === z)) send(z.ws, { t: "abgebrochen", grund: conv.abortReason, naechsterIn });
      return;
    }
    if (!only || only === f) {
      const team = conv.teamId ? store.team(conv.teamId) : null;
      const version = conv.versionId ? store.version(conv.versionId)?.nr : null;
      send(f?.ws, { t: "aufloesung", war: conv.art, team: team?.name ?? null, version,
                    urteil: conv.verdict?.urteil ?? null, richtig: conv.verdict?.urteil === conv.art, naechsterIn });
    }
    if (z && (!only || only === z)) send(z.ws, { t: "ergebnis", gehaltenFuer: conv.verdict?.urteil ?? null, naechsterIn });
  }

  endVerdict() {
    const takt = this.takt;
    if (!takt || takt.phase !== "urteil") return;
    for (const id of takt.convIds) {
      const c = this.convs.get(id);
      if (c && c.status === "urteil") this.abort(c, "kein-urteil");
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
        for (const pid of [c.frager, c.zeuge]) {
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
    this.sendOutcome(conv);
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
    const von = conv.frager === p.id ? "f" : "g";
    conv.msgs.push({ von, text });
    store.addMsg(conv.id, von, text);
    send(p.ws, { t: "nachricht", von: "ich", text });
    if (conv.art === "mensch") {
      const other = this.people.get(von === "f" ? conv.zeuge : conv.frager);
      send(other?.ws, { t: "nachricht", von: "gegenueber", text });
    } else if (von === "f") {
      this.botReply(conv);
    }
  }

  typing(p) {
    const conv = p.conv && this.convs.get(p.conv);
    if (!conv || conv.status !== "chat" || conv.art !== "mensch") return;
    const other = this.people.get(conv.frager === p.id ? conv.zeuge : conv.frager);
    send(other?.ws, { t: "tippt" });
  }

  async botReply(conv) {
    if (conv.botBusy) return; // Die laufende Antwort holt neue Nachrichten danach ab.
    conv.botBusy = true;
    try {
      // Kurz warten, falls noch eine zweite Nachricht kommt (Menschen schreiben oft zwei).
      // Die Wartezeit zählt zur Lesezeit (bubblePlan zieht sie ab).
      let started = Date.now();
      await sleep(scale(0.7));
      while (conv.status === "chat" && conv.msgs.at(-1)?.von === "f") {
        const incoming = conv.msgs.slice(conv.msgs.findLastIndex((m) => m.von === "g") + 1).map((m) => m.text).join(" ");
        const limited = check(globalChecks(config.limits));
        const answer = limited
          ? { kind: "error", text: "sorry, muss kurz weg" }
          : await askBot(conv.prompt, conv.msgs);
        recordUsage(this.sessionId, answer.usage);
        if (conv.status !== "chat") return;
        const f = () => this.people.get(conv.frager);
        for (const step of bubblePlan(answer.text, incoming, Date.now() - started)) {
          await sleep(step.pauseMs);
          if (conv.status !== "chat") return;
          // «schreibt …» wie bei Menschen: ein Signal jetzt und alle 1.5 s.
          const until = Date.now() + step.typeMs;
          while (Date.now() < until) {
            send(f()?.ws, { t: "tippt" });
            await sleep(Math.min(scale(1.5), until - Date.now()));
            if (conv.status !== "chat") return;
          }
          conv.msgs.push({ von: "g", text: step.text });
          store.addMsg(conv.id, "g", step.text);
          send(f()?.ws, { t: "nachricht", von: "gegenueber", text: step.text });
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
      laufend: this.takt
        ? this.takt.convIds.map((id) => {
            const c = this.convs.get(id);
            return c ? { id: c.id, status: c.status } : null;
          }).filter(Boolean)
        : [],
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

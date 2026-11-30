// Speicher: SQLite (in Node eingebaut) in data/maenschlich.db.
// Gespeichert werden nur Sitzungen, Teams, Prompt-Versionen, Gespräche und Urteile –
// keine Namen, keine IP-Adressen. Alles wird mit der Sitzung gelöscht, spätestens nach
// AUFBEWAHRUNG_TAGE (Standard 7).

import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = config.dbFile || path.resolve(here, "..", "data", "maenschlich.db");
if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });

export const db = new DatabaseSync(file);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS sitzungen (
    id TEXT PRIMARY KEY,
    klasse TEXT NOT NULL,
    erstellt INTEGER NOT NULL,
    loeschen_ab INTEGER NOT NULL,
    phase TEXT NOT NULL,             -- bauen | runde | ueberarbeiten | auswertung | beendet
    runde INTEGER NOT NULL DEFAULT 0,
    chat_sekunden INTEGER NOT NULL,
    bot_anteil REAL NOT NULL DEFAULT 0.5,
    in_tok INTEGER NOT NULL DEFAULT 0,
    out_tok INTEGER NOT NULL DEFAULT 0,
    cw_tok INTEGER NOT NULL DEFAULT 0,
    cr_tok INTEGER NOT NULL DEFAULT 0,
    aufrufe INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    sitzung_id TEXT NOT NULL REFERENCES sitzungen(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    erstellt INTEGER NOT NULL,
    gesperrt INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS versionen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    nr INTEGER NOT NULL,
    felder TEXT NOT NULL,
    prompt TEXT NOT NULL,
    erstellt INTEGER NOT NULL,
    UNIQUE (team_id, nr)
  );

  CREATE TABLE IF NOT EXISTS gespraeche (
    id TEXT PRIMARY KEY,
    sitzung_id TEXT NOT NULL REFERENCES sitzungen(id) ON DELETE CASCADE,
    runde INTEGER NOT NULL,
    takt INTEGER NOT NULL,
    art TEXT NOT NULL,               -- mensch | bot
    team_id TEXT,                    -- bei art = bot: das Team des Bots
    version_id INTEGER,
    start INTEGER NOT NULL,
    status TEXT NOT NULL,            -- laeuft | urteil | fertig | abgebrochen
    urteil TEXT,                     -- mensch | bot
    sicher INTEGER,                  -- 1 = sicher, 0 = eher
    begruendung TEXT,
    beamer INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS gespraeche_sitzung ON gespraeche (sitzung_id, runde);
  CREATE INDEX IF NOT EXISTS gespraeche_team ON gespraeche (team_id);

  CREATE TABLE IF NOT EXISTS nachrichten (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gespraech_id TEXT NOT NULL REFERENCES gespraeche(id) ON DELETE CASCADE,
    von TEXT NOT NULL,               -- f = fragende Person, g = Gegenüber (Mensch oder Bot)
    text TEXT NOT NULL,
    zeit INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS nachrichten_gespraech ON nachrichten (gespraech_id);
`);

// Spalten, die später dazukamen, bei älteren Datenbanken nachrüsten:
// Regel-Check (1.1) und das Urteil der zweiten Person in Mensch-Paaren (1.3).
for (const sql of [
  "ALTER TABLE versionen ADD COLUMN pruefung TEXT",
  "ALTER TABLE gespraeche ADD COLUMN urteil_b TEXT",
  "ALTER TABLE gespraeche ADD COLUMN sicher_b INTEGER",
  "ALTER TABLE gespraeche ADD COLUMN begruendung_b TEXT",
  // Bearbeitungs-Schlüssel (1.4): Nur das Gerät mit dem Schlüssel darf den Prompt ändern.
  "ALTER TABLE teams ADD COLUMN schluessel TEXT",
  // Antworttempo des Bots (1.5), JSON
  "ALTER TABLE versionen ADD COLUMN tempo TEXT",
]) {
  try {
    db.exec(sql);
  } catch {
    /* gibt es schon */
  }
}

const q = (sql) => db.prepare(sql);

const S = {
  insertSession: q(`INSERT INTO sitzungen (id, klasse, erstellt, loeschen_ab, phase, chat_sekunden, bot_anteil)
                    VALUES (?, ?, ?, ?, 'bauen', ?, 0.5)`),
  session: q(`SELECT * FROM sitzungen WHERE id = ?`),
  openSessionOfClass: q(`SELECT * FROM sitzungen WHERE klasse = ? AND phase <> 'beendet'
                         ORDER BY erstellt DESC LIMIT 1`),
  sessions: q(`SELECT * FROM sitzungen ORDER BY erstellt DESC`),
  setPhase: q(`UPDATE sitzungen SET phase = ?, runde = ? WHERE id = ?`),
  setSettings: q(`UPDATE sitzungen SET chat_sekunden = ?, bot_anteil = ? WHERE id = ?`),
  addTokens: q(`UPDATE sitzungen SET in_tok = in_tok + ?, out_tok = out_tok + ?, cw_tok = cw_tok + ?,
                cr_tok = cr_tok + ?, aufrufe = aufrufe + 1 WHERE id = ?`),
  deleteSession: q(`DELETE FROM sitzungen WHERE id = ?`),
  expired: q(`SELECT id FROM sitzungen WHERE loeschen_ab < ?`),

  insertTeam: q(`INSERT INTO teams (id, sitzung_id, name, code, erstellt, schluessel) VALUES (?, ?, ?, ?, ?, ?)`),
  setKey: q(`UPDATE teams SET schluessel = ? WHERE id = ?`),
  claimKey: q(`UPDATE teams SET schluessel = ? WHERE id = ? AND schluessel IS NULL`),
  team: q(`SELECT * FROM teams WHERE id = ?`),
  teamByCode: q(`SELECT * FROM teams WHERE code = ?`),
  teamsOfSession: q(`SELECT * FROM teams WHERE sitzung_id = ? ORDER BY erstellt`),
  teamNameTaken: q(`SELECT 1 FROM teams WHERE sitzung_id = ? AND lower(name) = lower(?)`),
  countTeams: q(`SELECT count(*) AS n FROM teams WHERE sitzung_id = ?`),
  setLocked: q(`UPDATE teams SET gesperrt = ? WHERE id = ?`),

  insertVersion: q(`INSERT INTO versionen (team_id, nr, felder, prompt, erstellt, tempo, pruefung) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  latestVersion: q(`SELECT * FROM versionen WHERE team_id = ? ORDER BY nr DESC LIMIT 1`),
  version: q(`SELECT * FROM versionen WHERE id = ?`),
  versionsOfTeam: q(`SELECT * FROM versionen WHERE team_id = ? ORDER BY nr`),
  setCheck: q(`UPDATE versionen SET pruefung = ? WHERE id = ?`),

  insertConv: q(`INSERT INTO gespraeche (id, sitzung_id, runde, takt, art, team_id, version_id, start, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'laeuft')`),
  conv: q(`SELECT * FROM gespraeche WHERE id = ?`),
  setConvStatus: q(`UPDATE gespraeche SET status = ? WHERE id = ?`),
  setVerdict: q(`UPDATE gespraeche SET urteil = ?, sicher = ?, begruendung = ? WHERE id = ?`),
  setVerdictB: q(`UPDATE gespraeche SET urteil_b = ?, sicher_b = ?, begruendung_b = ? WHERE id = ?`),
  setBeamer: q(`UPDATE gespraeche SET beamer = ? WHERE id = ?`),
  botLoad: q(`SELECT team_id, count(*) AS n FROM gespraeche
              WHERE sitzung_id = ? AND art = 'bot' AND status != 'abgebrochen'
              GROUP BY team_id`),
  convsOfSession: q(`SELECT g.*, t.name AS team_name, v.nr AS version_nr,
                       (SELECT count(*) FROM nachrichten n WHERE n.gespraech_id = g.id) AS anzahl
                     FROM gespraeche g
                     LEFT JOIN teams t ON t.id = g.team_id
                     LEFT JOIN versionen v ON v.id = g.version_id
                     WHERE g.sitzung_id = ? ORDER BY g.start DESC, g.id`),
  convsOfTeam: q(`SELECT g.*, v.nr AS version_nr FROM gespraeche g
                  LEFT JOIN versionen v ON v.id = g.version_id
                  WHERE g.team_id = ? AND g.art = 'bot' ORDER BY g.start`),
  abortRunning: q(`UPDATE gespraeche SET status = 'abgebrochen' WHERE status IN ('laeuft', 'urteil')`),

  insertMsg: q(`INSERT INTO nachrichten (gespraech_id, von, text, zeit) VALUES (?, ?, ?, ?)`),
  msgs: q(`SELECT von, text, zeit FROM nachrichten WHERE gespraech_id = ? ORDER BY id`),
};

export const store = {
  createSession(id, klasse, chatSeconds) {
    const now = Date.now();
    S.insertSession.run(id, klasse, now, now + config.retentionDays * 86_400_000, chatSeconds);
    return S.session.get(id);
  },
  session: (id) => S.session.get(id),
  openSessionOfClass: (klasse) => S.openSessionOfClass.get(klasse),
  sessions: () => S.sessions.all(),
  setPhase: (id, phase, runde) => S.setPhase.run(phase, runde, id),
  setSettings: (id, chatSeconds, botShare) => S.setSettings.run(chatSeconds, botShare, id),
  addTokens(id, u) {
    if (!id || !u) return;
    S.addTokens.run(
      u.input_tokens ?? 0,
      u.output_tokens ?? 0,
      u.cache_creation_input_tokens ?? 0,
      u.cache_read_input_tokens ?? 0,
      id,
    );
  },
  deleteSession: (id) => S.deleteSession.run(id),
  expiredSessions: (now) => S.expired.all(now).map((r) => r.id),

  createTeam(id, sessionId, name, code, schluessel) {
    S.insertTeam.run(id, sessionId, name, code, Date.now(), schluessel);
    return S.team.get(id);
  },
  team: (id) => S.team.get(id),
  teamByCode: (code) => S.teamByCode.get(code),
  teamsOfSession: (sid) => S.teamsOfSession.all(sid),
  teamNameTaken: (sid, name) => Boolean(S.teamNameTaken.get(sid, name)),
  countTeams: (sid) => S.countTeams.get(sid).n,
  setLocked: (id, locked) => S.setLocked.run(locked ? 1 : 0, id),
  /** Bearbeitung freigeben (null) */
  setKey: (id, key) => S.setKey.run(key, id),
  /** Schlüssel nur setzen, wenn die Bearbeitung frei ist. @returns {boolean} */
  claimKey: (id, key) => S.claimKey.run(key, id).changes === 1,

  /** @param {string|null} pruefung Regel-Check übernehmen (wenn nur das Tempo neu ist) */
  addVersion(teamId, felder, prompt, tempo, pruefung = null) {
    const last = S.latestVersion.get(teamId);
    const nr = (last?.nr ?? 0) + 1;
    S.insertVersion.run(teamId, nr, JSON.stringify(felder), prompt, Date.now(), JSON.stringify(tempo), pruefung);
    return S.latestVersion.get(teamId);
  },
  latestVersion: (teamId) => S.latestVersion.get(teamId),
  version: (id) => S.version.get(id),
  versionsOfTeam: (teamId) => S.versionsOfTeam.all(teamId),
  setCheck: (versionId, result) => S.setCheck.run(JSON.stringify(result), versionId),

  createConv(id, sessionId, runde, takt, art, teamId, versionId) {
    S.insertConv.run(id, sessionId, runde, takt, art, teamId, versionId, Date.now());
  },
  conv: (id) => S.conv.get(id),
  setConvStatus: (id, status) => S.setConvStatus.run(status, id),
  /** wer: "a" (Person A bzw. die einzige Person bei Bot-Gesprächen) oder "b" (zweite Person) */
  setVerdict: (id, wer, urteil, sicher, begruendung) =>
    (wer === "b" ? S.setVerdictB : S.setVerdict).run(urteil, sicher ? 1 : 0, begruendung, id),
  setBeamer: (id, on) => S.setBeamer.run(on ? 1 : 0, id),
  convsOfSession: (sid) => S.convsOfSession.all(sid),
  /** Gespräche pro Bot in der Sitzung, ohne abgebrochene. @returns {Map<string, number>} */
  botLoad: (sid) => new Map(S.botLoad.all(sid).map((r) => [r.team_id, r.n])),
  convsOfTeam: (teamId) => S.convsOfTeam.all(teamId),
  abortRunning: () => S.abortRunning.run(),

  addMsg: (convId, von, text) => S.insertMsg.run(convId, von, text, Date.now()),
  msgs: (convId) => S.msgs.all(convId),
};

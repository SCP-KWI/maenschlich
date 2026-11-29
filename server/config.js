// Liest die Einstellungen aus den Umgebungsvariablen (.env via docker compose).

function int(name, fallback) {
  const v = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

function num(name, fallback) {
  const v = Number.parseFloat(process.env[name] ?? "");
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

function parseClassCodes(raw) {
  // "5a:ALPHORN24,5b:BERGSEE24" -> Map(code -> klasse)
  const map = new Map();
  for (const entry of (raw ?? "").split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    const klasse = idx > 0 ? trimmed.slice(0, idx).trim() : trimmed;
    const code = (idx > 0 ? trimmed.slice(idx + 1) : trimmed).trim().toUpperCase();
    if (code) map.set(code, klasse);
  }
  return map;
}

const thinking = (process.env.BOT_THINKING || "between_tools").trim();

export const config = {
  port: int("PORT", 3000),
  apiKeySet: Boolean(process.env.ANTHROPIC_API_KEY),
  // "echt" = Anthropic-API, "fake" = feste Antworten ohne API (nur für Tests und Simulation)
  botMode: (process.env.BOT_MODE || "echt").trim(),
  model: (process.env.MODEL || "claude-sonnet-5-5").trim(),
  // Bots: "between_tools" (ohne Nachdenken, schnell) oder "adaptive"
  botThinking: thinking === "adaptive" ? "adaptive" : "between_tools",
  botEffort: (process.env.BOT_EFFORT || "low").trim(),
  coachEffort: (process.env.COACH_EFFORT || "medium").trim(),
  classCodes: parseClassCodes(process.env.CLASS_CODES),
  teacherCode: (process.env.LEHRER_CODE || "").trim(),
  retentionDays: int("AUFBEWAHRUNG_TAGE", 7),
  // Nur für Tests: alle Zeiten (Takt, Tippen) mit diesem Faktor multiplizieren.
  timeScale: num("ZEIT_FAKTOR", 1),
  dbFile: (process.env.DB_DATEI || "").trim(), // leer = data/maenschlich.db
  limits: {
    chatPerMinute: int("LIMIT_CHAT_PRO_MINUTE", 20), // Nachrichten pro Person (Runde, Übung)
    testPerMinute: int("LIMIT_TEST_PRO_MINUTE", 12), // Testchat pro Team
    testPerHour: int("LIMIT_TEST_PRO_STUNDE", 200),
    coachIntervalSec: int("LIMIT_COACH_ABSTAND_SEKUNDEN", 90),
    coachPerDay: int("LIMIT_COACH_PRO_TAG", 10), // pro Team
    globalPerHour: int("LIMIT_GLOBAL_PRO_STUNDE", 3000), // Modellaufrufe
    globalPerDay: int("LIMIT_GLOBAL_PRO_TAG", 12000),
    loginPerMinute: int("LIMIT_LOGIN_PRO_MINUTE", 60),
    teamsPerSession: int("LIMIT_TEAMS_PRO_SITZUNG", 30),
  },
  maxChatChars: int("MAX_CHAT_ZEICHEN", 200),
  maxPromptChars: int("MAX_PROMPT_ZEICHEN", 2000),
  maxReasonChars: 100,
  maxTeamName: 24,
  historyMessages: 24, // so viele Nachrichten eines Gesprächs bekommt der Bot höchstens
  // Takt: Chat-Dauer (änderbar durch die Lehrperson), Urteil, Auflösung (Sekunden)
  timing: {
    chatSeconds: int("CHAT_SEKUNDEN", 120),
    verdictSeconds: int("URTEIL_SEKUNDEN", 40),
    revealSeconds: int("AUFLOESUNG_SEKUNDEN", 12),
    startSeconds: int("START_SEKUNDEN", 5), // nach einem Neustart des Servers
    leadSeconds: int("VORLAUF_SEKUNDEN", 20), // vom Rundenstart bis zum ersten Gespräch
    graceSeconds: int("WIEDERVERBINDEN_SEKUNDEN", 20),
  },
  // Preise Claude Sonnet 5.5, USD pro 1 Mio. Tokens.
  // Quelle: platform.claude.com/docs/en/about-claude/pricing (Stand 29.11.2026)
  price: { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
};

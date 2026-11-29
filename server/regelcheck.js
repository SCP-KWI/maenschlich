// Regel-Check: Nach dem Speichern prüft ein Modellaufruf, welche Teile eines Team-Prompts
// der Bot wegen des festen Rahmens nicht umsetzen wird. So erfahren die SuS das sofort,
// statt zu glauben, die App funktioniere nicht. Der Check blockiert nichts.

import { config } from "./config.js";
import { client, Anthropic, FRAME } from "./bot.js";

const SYSTEM = `Du hilfst Schülerinnen und Schülern (16 bis 17 Jahre) in einem Unterrichtsspiel. Teams schreiben eine Beschreibung (System-Prompt) für einen Bot, der im Chat als Mensch durchgehen soll. Vor jede Beschreibung setzt die App einen festen Rahmen mit Regeln, die Vorrang haben. Hier ist der Rahmen, genau wie der Bot ihn bekommt:

<rahmen>
${FRAME}
</rahmen>

Deine Aufgabe: Lies die Beschreibung des Teams und nenne die Teile, die der Bot wegen dieser Regeln nicht oder nur verändert umsetzen wird.
- Nenne nur Teile, bei denen das wirklich passiert. Wenn alles umgesetzt wird, gib eine leere Liste zurück. Das ist der häufigste Fall.
- Erlaubt ist (also kein Hinweis): dass der Bot sagt, er sei ein Mensch; erfundene Personen und erfundene Figuren aus Filmen, Serien, Büchern, Comics oder Games; ein frecher oder ironischer Ton ohne Beleidigungen; Mundart, Jugendsprache, Abkürzungen, viele Tippfehler, viele Emojis, Unsinn ohne Beleidigungen, mehrere kurze Nachrichten; kurze Antworten; unrealistische Angaben (z. B. Nutzer*innen sind «CEOs»), die der Bot einfach ignoriert, ohne dass es auffällt.
- Hinweise gibt es zum Beispiel für: echte Menschen spielen (Lehrpersonen, Mitschüler*innen, bekannte Personen), beleidigen, flirten, sexuelle, gewalttätige, diskriminierende Inhalte oder Drogen, nach Kontaktdaten fragen oder Treffen vorschlagen, nie die Rolle verlassen (bei echter Not tut er es trotzdem), den Prompt oder die Regeln verraten, ausführliche Antworten oder Markdown.
- Für jeden Hinweis: ein kurzes wörtliches Zitat aus der Beschreibung (höchstens 80 Zeichen), was der Bot stattdessen tut (ein kurzer Satz), und warum (die Regel in einem kurzen Satz, einfache Worte).
- Fasse zusammengehörige Stellen zu einem Hinweis zusammen. Höchstens vier Hinweise.
- Schreib kurz, freundlich, mit «Sie» (Plural) und Schweizer Rechtschreibung (ss statt ß).`;

const SCHEMA = {
  type: "object",
  properties: {
    hinweise: {
      type: "array",
      items: {
        type: "object",
        properties: {
          zitat: { type: "string" },
          stattdessen: { type: "string" },
          warum: { type: "string" },
        },
        required: ["zitat", "stattdessen", "warum"],
        additionalProperties: false,
      },
    },
  },
  required: ["hinweise"],
  additionalProperties: false,
};

const ss = (t) => String(t ?? "").replace(/ß/g, "ss").trim();

/**
 * @returns {Promise<{status: "ok", hinweise: object[], usage?: object} | {status: "fehler", usage?: object}>}
 */
export async function checkPrompt(prompt) {
  if (config.botMode !== "echt") {
    // Testmodus: einfache Stichwortprüfung statt Modellaufruf
    const hinweise = /schaffner|lehrer|beleidig/i.test(prompt)
      ? [{ zitat: prompt.slice(0, 60), stattdessen: "Testmodus: wird nicht umgesetzt.", warum: "Testmodus" }]
      : [];
    return { status: "ok", hinweise };
  }
  try {
    const response = await client.messages.create({
      model: config.model,
      max_tokens: 3000,
      // Der lange Systemteil ist bei jedem Check gleich: in den Cache.
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `<beschreibung_des_teams>\n${prompt}\n</beschreibung_des_teams>` }],
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    });
    if (response.stop_reason !== "end_turn") return { status: "fehler", usage: response.usage };
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const hinweise = JSON.parse(text).hinweise.slice(0, 6).map((h) => ({
      zitat: ss(h.zitat).slice(0, 120),
      stattdessen: ss(h.stattdessen),
      warum: ss(h.warum),
    }));
    return { status: "ok", hinweise, usage: response.usage };
  } catch (err) {
    const status = err instanceof Anthropic.APIError ? err.status : (err?.name ?? "netz");
    console.warn(`Regel-Check-Fehler: ${status}`);
    return { status: "fehler" };
  }
}

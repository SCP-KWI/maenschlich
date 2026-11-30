// «Tipp vom Coach»: ein Modellaufruf liest den System-Prompt, die Begründungen und ein paar
// Verläufe und gibt drei Verbesserungsvorschläge. Er schreibt den Prompt bewusst nicht um.

import { config } from "./config.js";
import { client, Anthropic } from "./bot.js";

const SYSTEM = `Du bist Coach in einem Unterrichtsspiel an einer Kantonsschule (Informatik, Thema KI, SuS 16 bis 17 Jahre). Teams schreiben einen System-Prompt für einen Bot, der im Chat als 17-jährige Person aus Zürich durchgehen soll. Mitschülerinnen und Mitschüler chatten zwei Minuten mit dem Bot und raten, ob es ein Mensch oder ein Bot war, und begründen ihr Urteil kurz. Ein System-Prompt hat vier Teile: Persona, Nutzer*innen, Ton, Umfang und Grenzen. Dazu stellt das Team das Tempo ein: wie schnell der Bot tippt, wie lange er vor einer Antwort überlegt und ob er manchmal abgelenkt ist (lange Pause). Ohne Bedenkzeit antwortet er nach kurzer Lesezeit.

Deine Aufgabe: Gib dem Team genau drei konkrete Verbesserungsvorschläge für seinen Prompt, gestützt auf die Begründungen und Verläufe.
- Jeder Vorschlag nennt, was das Team ändern könnte, und woran du das in den Daten siehst (z. B. ein Zitat aus einer Begründung oder einem Verlauf).
- Schreib den Prompt nicht um und liefere keine fertigen Sätze zum Einfügen, höchstens einzelne Stichwörter als Beispiel. Das Team soll die Arbeit selbst machen.
- Ordne jeden Vorschlag einem der vier Teile oder dem Tempo zu. Das Tempo nur, wenn Begründungen oder Verläufe darauf hinweisen (z. B. «zu schnell geantwortet»).
- Nur Vorschläge, die zu einem fairen, freundlichen Schulspiel passen: nichts Beleidigendes, nichts Unangemessenes, keine echten Personen, keine persönlichen Daten.
- Sprich das Team mit «Sie» an (Plural), schreib einfach und kurz, Schweizer Rechtschreibung (ss statt ß).`;

const SCHEMA = {
  type: "object",
  properties: {
    tipps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          teil: { type: "string", enum: ["Persona", "Nutzer*innen", "Ton", "Umfang und Grenzen", "Tempo"] },
          vorschlag: { type: "string" },
          beleg: { type: "string" },
        },
        required: ["teil", "vorschlag", "beleg"],
        additionalProperties: false,
      },
    },
  },
  required: ["tipps"],
  additionalProperties: false,
};

function describe(prompt, tempo, verdicts, transcripts) {
  const lines = [`<system_prompt_des_teams>\n${prompt}\n</system_prompt_des_teams>`, `<tempo>${tempo}</tempo>`];
  if (verdicts.length === 0) {
    lines.push("Noch keine Urteile aus einer Runde. Stütze dich auf den Prompt.");
  } else {
    lines.push(
      "<urteile>",
      ...verdicts.map(
        (v) => `- ${v.urteil === "mensch" ? "für Mensch gehalten" : "als Bot erkannt"} (${v.sicher ? "sicher" : "eher"}): «${v.begruendung}»`,
      ),
      "</urteile>",
    );
  }
  for (const [i, t] of transcripts.entries()) {
    lines.push(
      `<verlauf nr="${i + 1}" urteil="${t.urteil}">`,
      ...t.msgs.map((m) => `${m.von === "f" ? "Fragende Person" : "Bot"}: ${m.text}`),
      "</verlauf>",
    );
  }
  return lines.join("\n");
}

/** @returns {Promise<{ok: true, tipps: object[], usage?: object} | {ok: false}>} */
export async function coachTips(prompt, tempo, verdicts, transcripts) {
  if (config.botMode !== "echt") {
    return {
      ok: true,
      tipps: [
        { teil: "Ton", vorschlag: "Testmodus: Beschreiben Sie, wie Ihre Person schreibt.", beleg: "–" },
        { teil: "Persona", vorschlag: "Testmodus: Geben Sie Ihrer Person Hobbys.", beleg: "–" },
        { teil: "Umfang und Grenzen", vorschlag: "Testmodus: Was tut sie bei Fangfragen?", beleg: "–" },
      ],
    };
  }
  try {
    const response = await client.messages.create({
      model: config.model,
      max_tokens: 6000,
      system: SYSTEM,
      messages: [{ role: "user", content: describe(prompt, tempo, verdicts, transcripts) }],
      thinking: { type: "adaptive" },
      output_config: { effort: config.coachEffort, format: { type: "json_schema", schema: SCHEMA } },
    });
    if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
      return { ok: false, usage: response.usage };
    }
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const tipps = JSON.parse(text).tipps.slice(0, 3).map((t) => ({
      teil: t.teil,
      vorschlag: t.vorschlag.replace(/ß/g, "ss"),
      beleg: t.beleg.replace(/ß/g, "ss"),
    }));
    return { ok: true, tipps, usage: response.usage };
  } catch (err) {
    const status = err instanceof Anthropic.APIError ? err.status : (err?.name ?? "netz");
    console.warn(`Coach-Fehler: ${status}`);
    return { ok: false };
  }
}

// Vorlage für den System-Prompt (gleich wie server/prompt.js).

export const FELDER = [
  {
    key: "persona", label: "Persona",
    hilfe: "Wer ist Ihr Bot? Alter, Wohnort, Schule, Hobbys, Familie, Vorlieben … (alles erfunden)",
    beispiel: "Du bist Mia, 17, …",
  },
  {
    key: "nutzer", label: "Nutzer*innen",
    hilfe: "Mit wem chattet der Bot? Was wollen diese Personen herausfinden?",
    beispiel: "Du chattest mit Jugendlichen aus deiner Klasse, die …",
  },
  {
    key: "ton", label: "Ton",
    hilfe: "Wie schreibt Ihr Bot? Länge, Gross-/Kleinschreibung, Tippfehler, Abkürzungen (ka, iwie, vllt …), Jugendsprache, Emojis, Dialekt, Unsinn …",
    beispiel: "Du schreibst …",
  },
  {
    key: "umfang", label: "Umfang und Grenzen",
    hilfe: "Worüber redet der Bot, worüber nicht? Was tut er bei Fangfragen («Bist du ein Bot?», Rechenaufgaben, Wissensfragen)?",
    beispiel: "Wenn jemand fragt, ob du ein Bot bist, …",
  },
  {
    key: "frei", label: "Weiteres",
    hilfe: "Alles, was nicht in die vier Teile passt (freiwillig).",
    beispiel: "",
  },
];

export function zusammensetzen(felder) {
  return FELDER.filter(({ key }) => (felder[key] ?? "").trim())
    .map(({ key, label }) => `${label}:\n${felder[key].trim()}`)
    .join("\n\n");
}

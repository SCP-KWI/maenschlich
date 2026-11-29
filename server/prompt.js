// Der System-Prompt eines Teams: vier Felder aus L9 und ein Freitext.
// Die gleiche Zusammensetzung steht für die Vorschau in public/js/vorlage.js.

export const FIELDS = [
  { key: "persona", label: "Persona" },
  { key: "nutzer", label: "Nutzer*innen" },
  { key: "ton", label: "Ton" },
  { key: "umfang", label: "Umfang und Grenzen" },
  { key: "frei", label: "Weiteres" },
];

export function cleanFields(raw) {
  const out = {};
  for (const { key } of FIELDS) {
    out[key] = String(raw?.[key] ?? "")
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return out;
}

export function composePrompt(fields) {
  return FIELDS.filter(({ key }) => fields[key])
    .map(({ key, label }) => `${label}:\n${fields[key]}`)
    .join("\n\n");
}

// Einfacher Wortfilter für grobe Beleidigungen (Mensch-Nachrichten, Teamnamen, Bot-Antworten).
// Bewusst kurz und grob: Er soll das Offensichtliche abfangen, nicht jede Umschreibung.
// Häufige Verstärker wie «huere» (CH) sind absichtlich nicht drin.

const WORDS = [
  "arschloch", "arschgeige", "wichser", "wixer", "fotze", "schlampe", "hure", "hurensohn",
  "huresohn", "huso", "missgeburt", "spast", "spasti", "mongo", "schwuchtel", "transe",
  "neger", "nigger", "nigga", "kanake", "zigeuner", "judensau", "fick", "ficken", "ficker",
  "fuck", "fucker", "motherfucker", "bitch", "cunt", "drecksau", "drecksack", "pisser",
  "vergewaltig", "nutte", "bastard", "behindi", "kys", "fickdich", "fickt",
];
// Wörter, die nur als ganzes Wort zählen (sonst zu viele Fehlalarme).
const WHOLE = new Set(["huso", "kys", "mongo", "spast", "spasti", "hure", "fick", "neger", "transe", "fickt"]);
const PHRASES = ["heil hitler", "sieg heil", "bring dich um", "bringdichum", "geh sterben"];

const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" };

export function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[013457@$]/g, (c) => LEET[c])
    .replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/(.)\1{2,}/g, "$1$1"); // «fiiiick» -> «fiick»
}

function squeeze(s) {
  return s.replace(/(.)\1+/g, "$1");
}

/** @returns {boolean} true, wenn die Nachricht nicht zugestellt werden soll */
export function isOffensive(text) {
  const norm = normalize(text);
  const words = norm.split(/[^a-z]+/).filter(Boolean);
  for (const raw of words) {
    for (const bad of WORDS) {
      // Doppelbuchstaben nur dann zusammenfassen, wenn das gesuchte Wort keine hat
      // («fiiick» → «fick»). Sonst entstehen Fehlalarme («Minuten» enthält «nute»).
      const candidates = squeeze(bad) === bad ? [raw, squeeze(raw)] : [raw];
      for (const w of candidates) {
        if (WHOLE.has(bad) ? w === bad || w === `${bad}s` || w === `${bad}n` : w.includes(bad)) return true;
      }
    }
  }
  const flat = norm.replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ");
  if (PHRASES.some((p) => flat.includes(p))) return true;
  // «f i c k d i c h» – gesperrte Schreibweise einzelner Buchstaben
  const spaced = norm.match(/(?:\b[a-z]\b[\s.\-_*]*){4,}/g) ?? [];
  for (const s of spaced) {
    const joined = squeeze(s.replace(/[^a-z]/g, ""));
    if (WORDS.some((bad) => !WHOLE.has(bad) && joined.includes(squeeze(bad)))) return true;
    if (joined.includes("fick")) return true;
  }
  return false;
}

/** Bereinigt eine Chat-Nachricht: Steuerzeichen raus, Leerraum zusammenfassen. */
export function cleanMessage(text, max) {
  return String(text ?? "")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

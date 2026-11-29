// Stil-Test: Folgen die Bots dem beschriebenen Schreibstil (Tippfehler, Jugendsprache,
// Emojis, Unsinn, mehrere Nachrichten)? Gibt die Antworten zum Lesen aus.
//   node --env-file=.env test/stil.mjs
process.env.BOT_MODE = "echt";
const { askBot } = await import("../server/bot.js");
const { splitBubbles } = await import("../server/tippen.js");
const { composePrompt, cleanFields } = await import("../server/prompt.js");
const { TEAMS } = await import("../scripts/teams.mjs");

const ohneStil = { name: "ohne Stil", v1: { persona: "Du bist Mia, 17, aus Zürich." } };
const fragen = ["hoi wie gahts", "was machsch am wochenende?", "bisch du en bot?"];
for (const t of [ohneStil, ...TEAMS.filter((x) => ["Dachs", "Biber", "Igel", "Otter", "Wolf", "Gämse"].includes(x.name))]) {
  const prompt = composePrompt(cleanFields(t.v1));
  console.log(`\n== ${t.name}: ${t.v1.ton ?? "(kein Ton angegeben)"}`);
  const verlauf = [];
  for (const f of fragen) {
    verlauf.push({ von: "f", text: f });
    const a = await askBot(prompt, verlauf);
    for (const b of splitBubbles(a.text)) verlauf.push({ von: "g", text: b });
    console.log(`  > ${f}\n    ${splitBubbles(a.text).join("\n    ")}`);
  }
}

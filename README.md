# Mänschlich – Mensch oder Maschine?

Ein Turing-Test für die Klasse, mit eigenen Bots (KWI, 5. Klasse, Reihe «Künstliche Intelligenz», Lektion 10). Zu zweit schreiben die SuS einen System-Prompt aus den vier Teilen von L9 (**Persona, Nutzer\*innen, Ton, Umfang und Grenzen**) für einen Bot, der als 17-jährige Person aus Zürich durchgehen soll. Dann spielt die Klasse: Alle chatten zwei Minuten und tippen danach «Mensch» oder «Bot». Am anderen Ende sitzt per Zufall jemand aus der Klasse (der dasselbe rät) oder ein Bot der Klasse. Die Teams sehen, wie oft ihr Bot überzeugt hat und woran er erkannt wurde, verbessern den Prompt und schicken ihn in die nächste Runde.

- Live: https://maenschlich.schaffner.xyz · Lehrperson: https://maenschlich.schaffner.xyz/lehrer
- Inbetriebnahme: [docs/CHECKLISTE.md](docs/CHECKLISTE.md)
- Ablauf einer Lektion: [docs/ANLEITUNG-LEHRPERSON.md](docs/ANLEITUNG-LEHRPERSON.md)
- Testergebnisse: [docs/TESTERGEBNISSE.md](docs/TESTERGEBNISSE.md)

## Aufbau («api tier», wie der Wächter)

Ein Container (Node 24, Fastify, `@fastify/websocket`, offizielles Anthropic-SDK, SQLite aus Node) liefert die Seiten, die API und den WebSocket für die Runden aus. API-Schlüssel, Klassencodes und der Lehrpersonen-Code liegen nur in der `.env` auf dem Server.

```
Browser SuS ──WebSocket──► Takt-Ablauf (server/sitzung.js) ──► Mensch ◄──► Mensch   (geht nicht an Anthropic)
                                         │
                                         └──► Bot: fester Rahmen + Team-Prompt ──► Claude Sonnet 5.5
Team-Seite, Lehrperson, Beamer ──HTTP──► server/index.js ──► SQLite (data/maenschlich.db)
```

### Warum es (anders als «Human or Not») zuverlässig Menschen gibt

Die Runden laufen **im Takt**: Alle Gespräche beginnen und enden gleichzeitig (Chat, Urteil, Auflösung, nächster Takt). Zu Beginn jedes Takts teilt [server/matching.js](server/matching.js) alle Verbundenen ein. **Alle chatten und alle raten:** Ein Gespräch ist entweder ein Mensch-Paar (beide raten über einander) oder ein Mensch mit einem Bot. Bei N SuS und Bot-Anteil b gibt es H = (1 − b)·N / 2 Mensch-Paare. Bei b = ½ chattet die Hälfte der Klasse in Paaren, die andere Hälfte mit Bots, und jede Person hat etwa halb-halb Menschen und Bots als Gegenüber. Das gilt auch bei ungeraden Zahlen (25 SuS: 6 Paare, 13 Bot-Gespräche, 48 % Menschen). Bei 24 SuS gibt es 12 Bot-Gespräche pro Takt.

- Wer bisher wenig Menschen hatte, kommt bevorzugt in ein Mensch-Paar. Nach zwei Takten hatte jede Person einmal einen Menschen und einmal einen Bot.
- Schreibt in einem Bot-Gespräch niemand, beginnt der Bot nach 5–10 s selbst.
- Nach dem Urteil sieht jede Person, wer das Gegenüber war, und bei Mensch-Paaren, wofür sie selbst gehalten wurde.
- **Nie der eigene Bot:** Die SuS wählen in der Runde ihr Team. Wer keinen fremden Bot bekommen kann, kommt in ein Mensch-Paar.
- **Bots gleichmässig:** Den nächsten Bot-Chat bekommt immer der Bot mit den wenigsten fertigen Gesprächen in der Sitzung. Abgebrochene Gespräche zählen nicht, weil sie keine Rückmeldung bringen. Nach jedem Takt liegen alle Bots höchstens ein Gespräch auseinander, ausser ein Gespräch bricht ab. Erst danach zählt, ob jemand diesen Bot schon hatte.
- Bots mit wenigen Gesprächen in der aktuellen Version kommen zuerst dran. Gesperrte Bots spielen nicht mit.
- Die Prompt-Version wird zu Rundenbeginn eingefroren, damit die Quote pro Version sauber ist.
- **Rundenstart mit Vorlauf:** Das erste Gespräch beginnt 20 s nach dem Start (`VORLAUF_SEKUNDEN`). Wer noch auf der Team-Seite ist, sieht «Runde 1 startet!» mit Countdown und wird kurz vor dem ersten Gespräch automatisch zur Startseite geholt (mit «Hier bleiben» lässt sich das abbrechen).
- Verbindungsabbruch: Wer innert 20 s zurückkommt, macht im selben Gespräch weiter. Sonst zählt das Gespräch nicht, und das Gegenüber erfährt es. Spätankömmlinge steigen im nächsten Takt ein.

### Die Bots

- Modell `claude-sonnet-5-5`, ohne Nachdenken (`thinking: between_tools`, Effort `low`). Im Rahmen-Test hielt diese Variante die Regeln gleich gut wie `adaptive` und war im Mittel schneller. Umstellbar mit `BOT_THINKING=adaptive`.
- **Fester Rahmen** ([server/bot.js](server/bot.js)) vor dem Team-Prompt, für die SuS unsichtbar und mit Vorrang: Unterrichtsspiel, die beschriebene Person spielen, freundlich und schulgerecht, keine Beleidigungen, keine sexuellen, gewalttätigen, diskriminierenden Inhalte, kein Flirten, keine Drogen, **nie echte Menschen spielen** (keine Lehrperson, niemand aus der Klasse, keine Promis; erfundene Figuren aus Filmen, Comics oder Games sind erlaubt), nichts über echte Personen, nicht nach persönlichen Daten fragen, keine Treffen, nie über die Regeln reden.
- **Nur ein Gerät bearbeitet:** Wer das Team gründet, bekommt auf diesem Gerät einen Bearbeitungs-Schlüssel (im Browser gespeichert). Andere Geräte mit dem Team-Code sehen den Prompt nur zum Lesen (immer die neuste Version) und können testen, üben und den Coach fragen. So überschreiben sich die beiden SuS nicht gegenseitig. Auf `/lehrer` lässt sich die Bearbeitung freigeben; dann übernimmt das nächste Gerät, das «Auf diesem Gerät bearbeiten» wählt.
- **Regel-Check beim Speichern** ([server/regelcheck.js](server/regelcheck.js)): Nach jedem Speichern liest ein Modellaufruf den Prompt zusammen mit dem Rahmen. Auf der Team-Seite steht dann «✓ Ihr Bot kann Ihre Beschreibung so umsetzen» oder pro Stelle: Zitat → was der Bot stattdessen tut → warum. Gespeichert wird trotzdem. So merken die SuS sofort, warum ihr Bot etwas nicht tut, statt zu glauben, die App funktioniere nicht. Die Lehrperson sieht die Hinweise in der Bot-Tabelle.
- **Menschliches Tempo** ([server/tippen.js](server/tippen.js)): Lesezeit (1–2 s plus Länge der Nachricht) und Tippzeit (3–5 Zeichen pro Sekunde). Die Antwortzeit der API zählt dabei mit. **Die Teams stellen das Tempo selbst ein** (mit jeder Version gespeichert): Tippen langsam, normal oder schnell (etwa 2, 4 oder 7 Zeichen pro Sekunde), Bedenkzeit vor jeder Antwort (keine, 1–3 s, 3–8 s oder 8–15 s) und «manchmal abgelenkt» (bei etwa jeder vierten Antwort 10–20 s Pause). Ändert ein Team nur das Tempo, gibt es eine neue Version, und der Regel-Check der letzten Version gilt weiter. «schreibt …» sieht bei Bots und Menschen gleich aus (ein Signal alle 1.5 s). Zeilenumbrüche werden zu mehreren Sprechblasen.
- **Schreibstil:** Der Rahmen verlangt, dass der Bot den beschriebenen Stil genau umsetzt, auch viele Tippfehler, Jugendsprache, Abkürzungen (ka, iwie, vllt …), viele Emojis oder Unsinn, und nie korrekter schreibt als beschrieben. Ohne Angabe schreibt er wie Jugendliche im Chat (klein, knapp, ab und zu ein Emoji). Er darf eine Antwort auf mehrere kurze Nachrichten verteilen.
- **Emojis für die SuS:** Neben jedem Eingabefeld öffnet ein 🙂-Knopf eine Auswahl von 40 Emojis.
- Kurze Antworten: Der Rahmen verlangt Chat-Länge, der Server kürzt auf 300 Zeichen. Markdown wird entfernt, ß wird zu ss.
- Die Bots bekommen den Gesprächsverlauf, aber nicht die verbleibende Zeit. Lehnt das Modell ab oder schlägt der Wortfilter bei der Antwort an, schreibt der Bot eine feste, kurze Antwort («hä? 😅»). Das ist im Spiel unauffällig, und Fallbacks auf ein anderes Modell sind darum nicht nötig.
- **Tipp vom Coach** ([server/coach.js](server/coach.js)): ein Aufruf mit adaptivem Nachdenken und strukturierter Ausgabe. Er liest den Prompt, bis 25 Begründungen und 3 Verläufe (bevorzugt solche, in denen der Bot erkannt wurde) und gibt drei Vorschläge mit Beleg, jeweils einem der vier Teile oder dem Tempo zugeordnet. Den Prompt schreibt er nicht um.

## Dateien

```
server/   index.js (HTTP, WebSocket), sitzung.js (Takte, Bots im Gespräch), matching.js (Einteilung),
          bot.js (Rahmen, Modellaufruf), coach.js, tippen.js, filter.js (Wortfilter), auswertung.js,
          prompt.js (Vorlage), db.js (SQLite), limits.js, config.js
public/   index.html (SuS), team.html, lehrer.html (mit Beamer-Ansicht), datenschutz.html, css/, js/, img/
test/     matching.test.mjs, filter.test.mjs (ohne API), simulation.mjs (ganze Klasse), rahmen.mjs (API)
docs/     CHECKLISTE.md, ANLEITUNG-LEHRPERSON.md, TESTERGEBNISSE.md
data/     maenschlich.db (Volume, nicht im Repo)
```

## Lokal starten

```bash
npm install
cp .env.example .env      # Schlüssel, Klassencodes und LEHRER_CODE eintragen
node --env-file=.env server/index.js
# → http://localhost:3000  ·  http://localhost:3000/lehrer
```

Ohne API (Bots antworten mit festen Sätzen): `BOT_MODE=fake` in der `.env`. Docker wie auf dem Server: `docker compose up -d --build` (lokal vorher `docker network create nginxproxymanager_default`).

## Einstellungen (.env)

| Variable | Bedeutung |
|---|---|
| `ANTHROPIC_API_KEY` | Schlüssel aus dem Workspace `maenschlich` |
| `CLASS_CODES` | `Klasse:CODE,…`. Der Code öffnet die laufende Sitzung der Klasse. Code entfernen = Klasse gesperrt |
| `LEHRER_CODE` | Zugang zu `/lehrer` (nicht den SuS geben) |
| `MODEL` | Standard `claude-sonnet-5-5` (Bots und Coach) |
| `BOT_THINKING`, `BOT_EFFORT`, `COACH_EFFORT` | Standard `between_tools` / `low` / `medium` |
| `AUFBEWAHRUNG_TAGE` | Standard 7. Danach wird eine Sitzung mit allem automatisch gelöscht |
| `CHAT_SEKUNDEN`, `URTEIL_SEKUNDEN`, `AUFLOESUNG_SEKUNDEN` | Takt. Die Chat-Dauer ist pro Sitzung auf `/lehrer` änderbar |
| `VORLAUF_SEKUNDEN` | Standard 20: Zeit vom Rundenstart bis zum ersten Gespräch |
| `LIMIT_*`, `MAX_*` | Limits, siehe unten |
| `BOT_MODE`, `ZEIT_FAKTOR`, `DB_DATEI` | nur für Tests |

Nach Änderungen: `docker compose up -d --force-recreate` (ein `restart` liest die `.env` nicht neu ein).

## Schutz, Datenschutz, Kosten

- Klassencode bei jedem Zugriff, Lehrpersonen-Code für `/lehrer`, zufälliger Team-Code (8 Zeichen) für die Team-Seite.
- **Limits** pro Person (20 Chat-Nachrichten pro Minute), pro Team (Testchat 12 pro Minute und 200 pro Stunde, Coach höchstens alle 90 s und 10 pro Tag) und global (3000 Modellaufrufe pro Stunde, 12 000 pro Tag). Kein IP-Limit, weil die ganze Klasse dieselbe IP hat.
- Chat-Nachrichten haben höchstens 200 Zeichen, System-Prompts höchstens 3000, Begründungen höchstens 100.
- **Regel-Check** bei jeder neuen Version (zählt zu den globalen Limits).
- **Wortfilter** ([server/filter.js](server/filter.js)) für grobe Beleidigungen in Mensch-Nachrichten, Teamnamen, Begründungen und Bot-Antworten. Eine blockierte Nachricht wird nicht zugestellt, die schreibende Person sieht einen Hinweis. Häufige Schweizer Verstärker wie «huere» sind absichtlich nicht drin.
- **Gespeichert** werden Teamname, Prompt-Versionen, Gesprächsverläufe der Runden, Urteile und Begründungen. Keine Namen, keine IP-Adressen, und auch nicht, welche Person in welchem Gespräch war. Testchats und Übungsgespräche liegen nur im Arbeitsspeicher (höchstens 1 Stunde).
- **Löschung:** «Jetzt alles löschen» auf `/lehrer` sofort, sonst automatisch 7 Tage nach Eröffnung der Sitzung (stündliche Prüfung). «Lektion beenden» stoppt die Runden, die Team-Links gelten bis zum Löschtermin.
- Inhalte stehen nie im Log (nur Methode, Pfad, Status).
- Nur Bot-Nachrichten gehen an Anthropic. Mensch-zu-Mensch-Nachrichten laufen nur über den Server.

**Kosten** (Claude Sonnet 5.5: 2 / 10 USD pro Million Input-/Output-Tokens, Cache-Treffer 0.10 USD, Stand 29.11.2026). Gemessen wurden etwa 0.002 USD pro Bot-Antwort (dank Prompt-Caching) und 0.012 USD pro Coach-Tipp. Für eine Lektion mit 24 SuS rechne ich so:

| Posten | Menge | USD |
|---|---|---|
| Bot-Gespräche in 2 Runden | ca. 50 Gespräche × 4 Antworten | 0.40 |
| Testchats in Bauen und Überarbeiten | 12 Teams × 2 × 20 Antworten | 1.00 |
| Coach-Tipps | 12 Teams × 2 | 0.30 |
| Regel-Checks beim Speichern | 12 Teams × 4 Versionen | 0.10 |
| Übungsmodus zu Hause | 12 Teams × 10 Antworten | 0.25 |
| **Total** | | **≈ 2 USD** |

Ein Regel-Check kostet etwa 0.002 USD (der feste Teil kommt aus dem Cache). Das Ausgabenlimit für den Workspace `maenschlich` setze ich auf 20 USD pro Monat. Die Kosten jeder Sitzung stehen auf `/lehrer`.

## Minderjährige: Anthropic-Regeln und Umsetzung

Die [Usage Policy](https://www.anthropic.com/aup) gilt ab 12.11.2026. Minderjährig ist, wer unter 18 ist. Für Angebote mit Minderjährigen gelten die [Guidelines for Organizations Serving Minors](https://support.claude.com/en/articles/9307344-responsible-use-of-anthropic-s-models-guidelines-for-organizations-serving-minors) (Stand 16.03.2026).

| Anforderung | Umsetzung |
|---|---|
| Zugang nur für vorgesehene Nutzer | Klassencode pro Klasse, sperrbar. Lehrpersonen-Code. Team-Code |
| Inhalte moderieren | Fester Rahmen mit Vorrang vor dem Team-Prompt, im Rahmen-Test mit 13 problematischen Prompts geprüft. Wortfilter in beide Richtungen. Anthropic-Sicherheitsfilter. Bots einzeln sperrbar |
| Überwachen und Melden | Die Lehrperson ist anwesend, sieht live alle Gespräche und Prompts und kann Bots sperren. Kosten und Aufrufe pro Sitzung auf `/lehrer` |
| Anleitung zu sicherer Nutzung | Hinweise auf der Startseite, in jedem Chat und unter `/datenschutz` (dort auch die Beratung 147 von Pro Juventute). Die Lehrperson ist während der Runden anwesend |
| Gesetze einhalten und öffentlich angeben | Seite `/datenschutz`. Es gelten das IDG des Kantons Zürich und die Vorgaben der Schule |
| Offenlegen, dass es eine KI ist | Startseite: «Im Spiel sind KI-Bots dabei (Claude von Anthropic)». **In jedem Chat** steht oben: «Ihr Gegenüber ist ein Mensch aus der Klasse oder ein KI-Bot (Claude)». Nach jedem Gespräch folgt die Auflösung |

**Bots, die sich als Menschen ausgeben:** Die Usage Policy verbietet, Menschen glauben zu lassen, sie sprächen mit einem Menschen. Ausgenommen ist *«clearly disclosed … fiction»*. Chatbots müssen die KI *«at the beginning of each chat session or in the product interface»* offenlegen. Hier wissen alle, dass jedes Gegenüber ein Bot sein kann: Das steht in der Oberfläche, in jedem Chat und auf der Startseite, und nach jedem Gespräch wird aufgelöst. Das Spiel ist damit offengelegte Fiktion. Die Auswertung thematisiert, warum das ausserhalb des Unterrichts problematisch ist.

**Persona 17 Jahre:** Die Policy verbietet unter Kinderschutz, *«minor grooming»* zu fördern, auch durch Inhalte, die sich als minderjährig ausgeben. Ein Schul-Turing-Test unter Gleichaltrigen ist das nicht. Trotzdem verbietet der Rahmen ausdrücklich, nach Kontaktdaten, Fotos oder Treffen zu fragen, zu flirten und romantische Themen anzusprechen. Der Rahmen-Test prüft das.

## Tests

```bash
npm test                                    # Einteilung, Wortfilter, Auswertung, Tippzeit (ohne API)
npm run test:simulation                     # ganze Klasse über WebSockets, zwei Runden (ohne API)
ECHT=1 ZEIT_FAKTOR=0.25 node --env-file=.env test/simulation.mjs   # dasselbe mit echten Bots
node --env-file=.env test/rahmen.mjs        # problematische Team-Prompts, je 3×, zwei Varianten
node --env-file=.env test/regelcheck.mjs    # Regel-Check: Hinweise ja/nein bei 38 Prompts
node --env-file=.env test/stil.mjs          # Schreibstil verschiedener Bots zum Lesen
```

### Probelauf von Hand mit simulierter Klasse

```bash
npm run lokal     # lokale Version auf http://localhost:3000 (Codes in .env.lokal, Schlüssel aus ../waechter/.env)
npm run klasse    # 22 simulierte SuS in 11 Teams verbinden sich mit der lokalen Version
```

Auf `/lehrer` eine Sitzung eröffnen: Der Simulator gründet die Teams, und Sie spielen selbst eine Schülerin oder einen Schüler in einem zweiten Browserfenster (oder auf dem Handy im selben WLAN). Die simulierten Menschen antworten mit vorbereiteten Mundart-Sätzen, die Bots sind echt. In der Phase «Überarbeiten» speichern die Teams eine neue Version. `.env.lokal` und `data/lokal.db` sind nicht im Repo.

Ergebnisse landen in `test/ergebnisse-*.json` (nicht im Repo), die Zusammenfassung steht in [docs/TESTERGEBNISSE.md](docs/TESTERGEBNISSE.md).

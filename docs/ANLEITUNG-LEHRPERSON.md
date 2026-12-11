# Anleitung für die Lehrperson: eine Lektion mit «Mänschlich»

Lektion 10 der Reihe «Künstliche Intelligenz», 45 Minuten, etwa 24 SuS. Sie brauchen den Lehrpersonen-Code und den Klassencode (beide in der `.env` auf dem Server).

## Vor der Lektion (2 Minuten)

1. `https://maenschlich.schaffner.xyz/lehrer` öffnen, Lehrpersonen-Code eingeben.
2. Bei der Klasse auf **«Neue Sitzung eröffnen»** klicken. Die Sitzung steht in der Phase «Bauen».
3. Einstellungen: Chat-Dauer **2:00** und «Gespräche mit Bot: **die Hälfte**». Unter den Einstellungen sehen Sie, wie viele Gespräche pro Bot und Runde zu erwarten sind. Wollen Sie mehr Rückmeldung pro Bot, nehmen Sie 1:30.
4. Klassencode und Adresse `maenschlich.schaffner.xyz` an die Tafel schreiben. Der Klassencode steht auf `/lehrer` gross unter dem Klassennamen und auf jeder Klassenkarte.

## Ablauf

| Min. | Phase | In der App |
|---|---|---|
| 3 | Einstieg | Startseite auf dem Beamer zeigen: Was ist ein Turing-Test? Im Spiel sind KI-Bots dabei, die sich als Menschen ausgeben, nur in diesem Spiel. Sie können alle Gespräche lesen. |
| 10 | Bot bauen (zu zweit, ein Gerät) | Phase **Bauen**. Die SuS geben den Klassencode ein, gründen ein Team (Fantasiename), füllen die vier Teile aus, stellen das **Tempo** ein (Tippen, Bedenkzeit, manchmal abgelenkt), speichern (v1) und testen im Testchat. Nach dem Speichern zeigt der **Regel-Check**, ob der Bot alles umsetzen kann oder welche Stelle er wegen der festen Regeln weglässt (z. B. echte Personen, Beleidigungen). Die Regeln müssen Sie also nicht jedem Team erklären. Auf `/lehrer` sehen Sie, welche Teams schon eine Version haben («Bots bereit») und wo der Regel-Check etwas gefunden hat. |
| 8 | Runde 1 (alle einzeln) | **«▶ Runde 1 starten»**. Das erste Gespräch beginnt nach 20 s. Wer noch auf der Team-Seite ist, wird automatisch zur Startseite geholt. Die Partnerin oder der Partner öffnet die Startseite auf dem eigenen Gerät. Alle wählen oben ihr Team, damit sie nie mit dem eigenen Bot chatten. Der Server teilt im Takt ein: chatten, Urteil mit Begründung, Auflösung, nächstes Gespräch. Nach etwa 8 Minuten auf **«Überarbeiten»** klicken: Der laufende Takt wird noch zu Ende gespielt. |
| 7 | Überarbeiten (zu zweit) | Phase **Überarbeiten**. Auf der Team-Seite unter «Rückmeldung»: Täuschungsquote, Begründungen, Verläufe, «Tipp vom Coach». Prompt überarbeiten und als v2 speichern. |
| 8 | Runde 2 | **«▶ Runde 2 starten»**. Es spielt die zuletzt gespeicherte Version jedes Teams. Am Ende auf **«Auswertung»** klicken. |
| 9 | Auswertung (Plenum) | **«Beamer-Ansicht»**: Rangliste, «Woran erkannt?», ausgewählte Gespräche (mit «Wer war es?»), «Zum Schluss» mit Diskussionsfragen. |

## Während der Runden

- **Kennzahlen:** verbundene SuS, Takt und Restzeit, Anzahl Gespräche (davon Mensch–Mensch), Kosten.
- **Verteilung:** Jeder Bot bekommt gleich viele Gespräche. Nach jedem Takt liegen alle höchstens eins auseinander, ausser ein Gespräch bricht ab. Abgebrochene Gespräche zählen nicht und werden ausgeglichen.
- **Mitlesen:** In der Gesprächsliste auf «lesen» klicken. Laufende Gespräche aktualisieren sich alle 2 Sekunden.
- **Bearbeitung:** Nur das Gerät, auf dem ein Team gegründet wurde, kann den Prompt ändern. Muss ein anderes Gerät übernehmen (Laptop gewechselt, Browserdaten gelöscht), in der Spalte «Bearbeitung» auf «freigeben» klicken. Auf dem neuen Gerät erscheint dann «Auf diesem Gerät bearbeiten».
- **Regel-Check:** Die Spalte zeigt ✓ oder «⚠ 2 Hinweise». Unter «lesen» stehen die Hinweise zu jeder Version.
- **Bot sperren:** In der Tabelle «Bots» das Häkchen setzen. Der Bot bekommt ab dem nächsten Takt keine Gespräche mehr, und das Team kann ihn nicht mehr testen. Das Team sieht den Hinweis auf seiner Seite.
- **Beamer-Gespräche auswählen:** In der Gesprächsliste bei 1–2 fertigen Gesprächen «Beamer» ankreuzen. Gut sind ein knapp erkannter Bot und ein Mensch, der für einen Bot gehalten wurde.
- **Runde sofort abbrechen:** nur im Notfall. Laufende Gespräche zählen dann nicht.
- Wer zu spät kommt, steigt im nächsten Takt ein. Wer kurz die Verbindung verliert (Handy gesperrt), kommt beim Neuladen ins selbe Gespräch zurück. Geht es nicht auf, setzt eine Person einen Takt aus.

## Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| SuS bleiben bei «Gleich geht es los» | Seite neu laden. Bleibt es so, lässt das Netz vielleicht keine WebSockets durch (Checkliste H). |
| Bots antworten «internet spinnt» | Guthaben oder Ausgabenlimit in der Anthropic-Konsole prüfen. |
| Ein Team ist nie dran | Es hat noch keine Version gespeichert («noch keine» in der Tabelle) oder ist gesperrt. |
| Jemand chattet mit dem eigenen Bot | Das passiert nur, wenn oben das falsche Team gewählt ist. Das Team auf der Startseite oben einstellen. |
| Unpassende Nachricht | Grobe Beleidigungen filtert die App. Gespräch mitlesen, mit der Person reden, Bot falls nötig sperren. |

## Probelauf vor der ersten Lektion

Auf dem Laptop: `npm run lokal` und `npm run klasse` (siehe README). Dann auf `http://localhost:3000/lehrer` eine Sitzung eröffnen. 22 simulierte SuS gründen 11 Teams und spielen mit. Sie selbst spielen in einem zweiten Fenster eine Schülerin oder einen Schüler und steuern im ersten Fenster die Phasen.

## Nach der Lektion

- **«Lektion beenden»:** Es gibt keine Runden mehr. Die Teams können mit ihrem Team-Link bis zum Löschtermin (7 Tage nach Eröffnung) weiterarbeiten, die Statistik ansehen und im **Übungsmodus** gegen die Bots der Klasse spielen. Dort gibt es nur Bots, und die App sagt das.
- **«Jetzt alles löschen»:** Wenn niemand mehr weiterarbeiten soll. Zum Bestätigen den Klassennamen eingeben. Ohne diesen Klick löscht die App alles automatisch nach 7 Tagen.

## Für die Auswertung (Stichworte)

- Woran wurden Bots erkannt? Meistens Rechtschreibung, Tempo, Allwissen, Gegenfragen, «zu nett». Das sind die vier Teile des Prompts, besonders Ton sowie Umfang und Grenzen, und die Tempo-Einstellung.
- Menschen, die für Bots gehalten wurden: Was macht uns «menschlich»?
- Ausserhalb des Spiels: Bots müssen sich als KI zu erkennen geben (Usage Policy von Anthropic, EU AI Act Art. 50). Wo würden Bots, die als Menschen durchgehen, Schaden anrichten (Betrug, Fake-Profile, Meinungsmache)?

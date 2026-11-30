# Checkliste: «Mänschlich» in Betrieb nehmen

Reihenfolge einhalten. Platzhalter in `<…>` ersetzen.

## A. Anthropic-Konsole (platform.claude.com)

- [ ] **Workspace anlegen:** Settings → Workspaces → «Create workspace», Name `maenschlich`.
- [ ] **Ausgabenlimit für den Workspace:** im Workspace unter *Limits* ein Monatslimit von **20 USD** setzen. Eine Lektion kostet etwa 2 USD.
- [ ] **Benachrichtigung** bei **10 USD**, falls verfügbar.
- [ ] **Guthaben prüfen:** Unter Billing müssen Credits vorhanden sein. Sonst antworten die Bots nur «sorry, mein internet spinnt grad».
- [ ] **API-Schlüssel erstellen:** im Workspace `maenschlich` → API Keys → «Create Key», Name `maenschlich-server`. Den Schlüssel nur in die `.env` auf dem Server kopieren.
- [ ] Hinweis: Die Tests liefen mit dem Schlüssel aus der lokalen Wächter-`.env` auf dem Laptop (Kosten unter 1 USD im Workspace `waechter`).

## B. GitHub (privates Repo)

- [ ] Auf GitHub ein privates Repo `SCP-KWI/maenschlich` anlegen (leer, ohne README).
- [ ] Lokal hochladen:

```bash
cd ~/Documents/Development/maenschlich
git remote add origin git@github.com:SCP-KWI/maenschlich.git
git push -u origin main
```

- [ ] Deploy Key für den Server (nur lesen), wie beim Wächter:

```bash
ssh pip@<server>
ssh-keygen -t ed25519 -f ~/.ssh/maenschlich_deploy -N "" -C "maenschlich-server"
cat ~/.ssh/maenschlich_deploy.pub
```

- [ ] Public Key eintragen: Repo → Settings → Deploy keys → «Add deploy key», Titel `server`, **«Allow write access» NICHT ankreuzen**.
- [ ] In `~/.ssh/config` auf dem Server anfügen:

```
Host github-maenschlich
  HostName github.com
  User git
  IdentityFile ~/.ssh/maenschlich_deploy
  IdentitiesOnly yes
```

## C. Server: App installieren

```bash
cd /opt/phisch_apps
git clone git@github-maenschlich:SCP-KWI/maenschlich.git maenschlich
cd maenschlich
cp .env.example .env
chmod 600 .env
nano .env
```

- [ ] In `.env` ausfüllen:
  - `ANTHROPIC_API_KEY`: der Schlüssel aus A.
  - `CLASS_CODES`: pro Klasse `Klasse:CODE`, z. B. `5a:ALPENFUCHS,5b:SEEBLICK`. Andere Codes als beim Wächter nehmen.
  - `LEHRER_CODE`: ein langer Code nur für Sie, z. B. aus `openssl rand -base64 18`.
- [ ] **Datenordner:** Der Container läuft als UID 1000.

```bash
id -u            # Ist das 1000? Dann reicht:
mkdir -p data
# Sonst zusätzlich:
sudo chown 1000:1000 data
```

- [ ] Bauen und starten:

```bash
docker compose up -d --build
docker compose logs --tail 20
```

Im Log muss `Server listening at http://0.0.0.0:3000` stehen. Warnungen zu fehlenden Werten stehen ebenfalls dort. **Achtung:** Den Docker-Build konnte ich auf dem Laptop nicht testen (Podman-Fehler). Darum diesen Schritt genau prüfen und dann im Container den Test ohne API laufen lassen:

```bash
docker compose exec maenschlich node -e "require('node:sqlite'); console.log('sqlite ok')"
```

## D. Hostpoint: DNS

- [ ] CNAME anlegen: `maenschlich.schaffner.xyz` → `schaffnerxyz.duckdns.org`
- [ ] Etwa 5 Minuten warten, dann prüfen:

```bash
nslookup maenschlich.schaffner.xyz
```

## E. Nginx Proxy Manager

**Achtung:** Diese App läuft auf **Port 3000** und braucht **WebSockets**.

1. [ ] Proxy Host anlegen, **noch ohne SSL**:
   - Domain Names: `maenschlich.schaffner.xyz`
   - Scheme: `http`
   - Forward Hostname / IP: `maenschlich`
   - Forward Port: `3000`
   - «Block Common Exploits» an
   - **«Websockets Support» an** (sonst kommen die Runden nicht zustande)
   - Speichern.
2. [ ] Prüfen, ob die `.conf` geschrieben wurde:

```bash
grep -l "maenschlich.schaffner.xyz" /home/pip/docker/npm/data/nginx/proxy_host/*.conf
```

   Erscheint keine Datei, den Proxy Host löschen und neu anlegen (NPM-Bug).
3. [ ] Proxy Host bearbeiten → SSL → «Request a new SSL Certificate», «Force SSL» und «HTTP/2» an → Speichern.
4. [ ] `https://maenschlich.schaffner.xyz/api/health` öffnen. Erwartet wird `{"ok":true}`.

## F. Dashboard

- [ ] In `/opt/phisch_apps/dashboard/apps.json` diesen Eintrag ergänzen (gleicher Inhalt wie `app.json`):

```json
{
  "name": "Mänschlich",
  "description": "Mensch oder Maschine? Ein Turing-Test für die Klasse: Teams bauen Bots, die als Mensch durchgehen sollen.",
  "icon": "🤖",
  "route": "https://maenschlich.schaffner.xyz",
  "tags": ["KWI", "KI"],
  "tier": "api"
}
```

```bash
cd /opt/phisch_apps/dashboard && docker compose restart
```

## G. Abschlusstest (Inkognito-Fenster, dazu ein Handy)

- [ ] `https://maenschlich.schaffner.xyz/lehrer` → Lehrpersonen-Code → «Neue Sitzung eröffnen» für eine Klasse.
- [ ] Im Inkognito-Fenster: Klassencode → Team gründen → Prompt ausfüllen → speichern → Testchat (die Antwort kommt mit Tippverzögerung).
- [ ] Auf dem Handy: Klassencode → noch ein Team gründen und speichern.
- [ ] `/lehrer` → «Runde 1 starten». Beide Geräte werden eingeteilt (bei zwei Personen: Mensch–Mensch oder je ein Bot). Chatten, Urteil abgeben, Auflösung prüfen.
- [ ] Ein Gespräch auf `/lehrer` mitlesen. «Überarbeiten» → Team-Seite → Rückmeldung und «Tipp vom Coach».
- [ ] «Auswertung» → Beamer-Ansicht durchklicken.
- [ ] «Jetzt alles löschen» → die Team-Links funktionieren nicht mehr.
- [ ] Am nächsten Tag in der Anthropic-Konsole (Usage) prüfen, ob die Kosten zu `/lehrer` passen.

## H. Vor dem Einsatz in der Klasse

- [ ] Bei der Schulleitung oder der ICT klären, ob für KI-Tools mit SuS eine Freigabe oder Information nötig ist (Datenschutz Kanton Zürich, IDG). Neu gegenüber dem Wächter: Gesprächsverläufe werden bis zu 7 Tage gespeichert, und die SuS chatten anonym miteinander.
- [ ] Testen, ob das Schul-WLAN WebSockets durchlässt: Abschlusstest G einmal im Schulnetz machen.

## Update auf Version 1.4

- [ ] In der `.env` auf dem Server `MAX_PROMPT_ZEICHEN=2000` auf `3000` ändern (oder die Zeile löschen, dann gilt 3000).
- [ ] `git pull && docker compose up -d --build --force-recreate`
- [ ] Teams aus älteren Sitzungen haben noch keinen Bearbeitungs-Schlüssel: Das erste Gerät, das «Auf diesem Gerät bearbeiten» wählt, übernimmt.

## Update auf Version 1.5

- [ ] `git pull && docker compose up -d --build --force-recreate`. An der `.env` ändert sich nichts. Die Datenbank bekommt beim Start die neue Spalte für das Tempo. Ältere Versionen spielen mit dem Standard-Tempo (normal, keine Bedenkzeit).

## Im Betrieb

| Was | Befehl im Ordner `/opt/phisch_apps/maenschlich` |
|---|---|
| Neue Version holen | `git pull && docker compose up -d --build` |
| `.env` geändert (Klasse sperren, Limits) | `docker compose up -d --force-recreate` |
| Logs ansehen | `docker compose logs --tail 50` |
| Alle Daten aller Sitzungen löschen | `docker compose down && rm data/maenschlich.db* && docker compose up -d` |

`docker compose restart` liest die `.env` **nicht** neu ein. Ein Neustart während einer Runde bricht die laufenden Gespräche ab (sie zählen dann nicht). Die Runde läuft danach von selbst weiter.

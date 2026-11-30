// Gemeinsame Hilfsfunktionen für alle Seiten.

// ---------- Speicher (immer mit try/catch: privates Fenster, gesperrte Website-Daten) ----------

function store(kind) {
  try {
    return window[kind];
  } catch {
    return null;
  }
}
const local = store("localStorage");
const session = store("sessionStorage");

function read(s, key, fallback) {
  try {
    const raw = s?.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function write(s, key, value) {
  try {
    if (value === null || value === undefined) s?.removeItem(key);
    else s?.setItem(key, JSON.stringify(value));
  } catch {
    /* läuft ohne Speichern weiter */
  }
}

export const speicher = {
  get: (k, f = null) => read(local, k, f),
  set: (k, v) => write(local, k, v),
  sget: (k, f = null) => read(session, k, f),
  sset: (k, v) => write(session, k, v),
};

export function zufallsId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- DOM ----------

export const $ = (sel, root = document) => root.querySelector(sel);

/** el("p", { class: "x" }, "Text", kind) */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function zeige(id, gruppe = ".ansicht") {
  for (const n of document.querySelectorAll(gruppe)) n.hidden = n.id !== id;
  window.scrollTo({ top: 0 });
}

// ---------- Server ----------

export async function api(pfad, { method = "GET", body, headers = {} } = {}) {
  try {
    const res = await fetch(pfad, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* leer */
    }
    return { ok: res.ok, status: res.status, data: data ?? {} };
  } catch {
    return { ok: false, status: 0, data: { error: "netz" } };
  }
}

// ---------- Zeit ----------

export function mmss(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Countdown in einem Element. Gibt eine Stopp-Funktion zurück. */
export function countdown(node, ms, { balken = null, onEnde = null } = {}) {
  const ende = Date.now() + ms;
  const total = ms;
  const tick = () => {
    const left = ende - Date.now();
    node.textContent = mmss(left);
    node.classList.toggle("knapp", left < 20_000);
    if (balken) balken.style.width = `${Math.max(0, (left / total) * 100)}%`;
    if (left <= 0) {
      clearInterval(timer);
      onEnde?.();
    }
  };
  const timer = setInterval(tick, 250);
  tick();
  return () => clearInterval(timer);
}

export function datum(ms) {
  return new Date(ms).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric" });
}

// ---------- Chat-Anzeige ----------

export class ChatAnzeige {
  constructor(verlauf, tipptZeile) {
    this.verlauf = verlauf;
    this.tippt = tipptZeile;
    this.tipptTimer = null;
  }
  leeren() {
    this.verlauf.replaceChildren();
    this.tipptAus();
  }
  add(von, text) {
    if (von === "gegenueber") this.tipptAus();
    const cls = von === "ich" ? "blase ich" : von === "system" ? "blase system" : "blase";
    this.verlauf.append(el("div", { class: cls }, text));
    this.verlauf.scrollTop = this.verlauf.scrollHeight;
  }
  /** «schreibt …» für ein paar Sekunden zeigen (gleich bei Menschen und Bots). */
  tipptAn(ms = 3000) {
    this.tippt.replaceChildren(el("span", {}, "schreibt …"));
    clearTimeout(this.tipptTimer);
    this.tipptTimer = setTimeout(() => this.tipptAus(), ms);
  }
  tipptAus() {
    clearTimeout(this.tipptTimer);
    this.tippt.replaceChildren();
  }
}

/** Zeigt Bot-Antworten mit Pause und Tippen an (Testchat, Übung). */
export async function abspielen(chat, antworten, nochAktiv = () => true) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const a of antworten) {
    await sleep(a.pauseMs);
    if (!nochAktiv()) return;
    let rest = a.typeMs;
    while (rest > 0) {
      chat.tipptAn(2500);
      const step = Math.min(1500, rest);
      await sleep(step);
      rest -= step;
      if (!nochAktiv()) return;
    }
    chat.add("gegenueber", a.text);
  }
}

export const FEHLER = {
  netz: "Keine Verbindung zum Server. Bitte nochmals versuchen.",
  klassencode: "Diesen Klassencode kenne ich nicht.",
  teamcode: "Diesen Team-Code kenne ich nicht (oder die Daten sind schon gelöscht).",
  "keine-sitzung": "Für diese Klasse ist gerade keine Sitzung offen.",
  phase: "Das geht in dieser Phase nicht.",
  name: "Bitte einen Teamnamen mit mindestens 2 Zeichen.",
  "name-filter": "Dieser Teamname geht nicht. Bitte einen anderen wählen.",
  "name-vergeben": "Diesen Teamnamen gibt es schon.",
  "zu-viele-teams": "Es gibt schon sehr viele Teams in dieser Sitzung.",
  limit: "Etwas viel auf einmal. Bitte kurz warten.",
  runde: "Während einer Runde ist das gesperrt.",
  "keine-version": "Speichern Sie zuerst eine Version Ihres Prompts.",
  "keine-bots": "Es gibt noch keine anderen Bots in der Klasse.",
  gesperrt: "Ihr Bot wurde von der Lehrperson gesperrt.",
  leer: "Der Prompt ist noch leer.",
  "zu-lang": "Der Prompt ist zu lang.",
  "nur-lesen": "Auf diesem Gerät kann der Prompt nicht geändert werden (nur auf dem Gerät, auf dem das Team gegründet wurde).",
  vergeben: "Ein anderes Gerät bearbeitet den Prompt schon.",
  coach: "Der Coach ist gerade nicht erreichbar. Bitte später nochmals.",
};
export const fehlerText = (data) => FEHLER[data?.error] ?? "Etwas ist schiefgelaufen. Bitte nochmals versuchen.";

// ---------- Emoji-Auswahl neben einem Eingabefeld ----------

const EMOJIS = [
  "😂", "🤣", "😅", "😊", "🙂", "😉", "😏", "😍", "🥰", "😎", "🤔", "🙄", "😬", "😭", "🥲", "😴",
  "🤯", "😡", "🥺", "🫠", "🙈", "🤷", "👀", "💀", "🤡", "🤖", "🔥", "✨", "💯", "👍", "👎", "🙏",
  "❤️", "💔", "🎉", "⚽", "🍕", "🎮", "📚", "🐶",
];

/**
 * Knopf «🙂», der eine Emoji-Auswahl öffnet und das Emoji an der Cursor-Stelle einfügt.
 * Die Auswahl hängt am Formular (position: relative), damit sie auf dem Handy nicht übersteht.
 */
export function emojiKnopf(feld) {
  const panel = el("div", { class: "emoji-panel", role: "group", "aria-label": "Emoji auswählen", hidden: true });
  const knopf = el("button", { type: "button", class: "emoji-knopf", title: "Emoji einfügen", "aria-label": "Emoji einfügen", "aria-expanded": "false" }, "🙂");
  const zu = () => {
    panel.hidden = true;
    knopf.setAttribute("aria-expanded", "false");
  };
  for (const e of EMOJIS) {
    panel.append(el("button", { type: "button", class: "emoji", "aria-label": e, onclick: () => {
      const max = feld.maxLength > 0 ? feld.maxLength : Infinity;
      if (feld.value.length + e.length > max) return;
      const start = feld.selectionStart ?? feld.value.length;
      const ende = feld.selectionEnd ?? start;
      feld.setRangeText(e, start, ende, "end");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
      feld.focus();
    } }, e));
  }
  knopf.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    knopf.setAttribute("aria-expanded", String(!panel.hidden));
  });
  document.addEventListener("click", (ev) => {
    if (!panel.hidden && !panel.contains(ev.target) && ev.target !== knopf) zu();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !panel.hidden) {
      zu();
      knopf.focus();
    }
  });
  feld.form?.addEventListener("submit", zu);
  // Knopf vor «Senden», Auswahl ans Formular
  const senden = feld.form?.querySelector('button[type="submit"]');
  feld.form?.insertBefore(knopf, senden ?? null);
  feld.form?.append(panel);
  return knopf;
}

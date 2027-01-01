/* Compy — team server client (background only).
   The only place in the extension that talks to the network, and only after
   the user has entered a personal team key. */

import "../lib/store.js";
import "../lib/team.js";

const WLN = globalThis.WLN;
const Team = globalThis.WLNTeam;

const TIMEOUT_MS = 20000;
const NOTE_MAX = 5000; // server limit for a note

class TeamError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function getLocal(key) {
  return new Promise((resolve) => chrome.storage.local.get(key, (r) => resolve(r[key])));
}
function setLocal(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}
function removeLocal(keys) {
  return new Promise((resolve) => chrome.storage.local.remove(keys, resolve));
}

function codeForStatus(status) {
  if (status === 401) return "unauthorized";
  if (status === 403) return "not_allowed";
  if (status === 413) return "too_large";
  if (status === 429) return "rate";
  return "unknown";
}

async function call(server, key, path, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(server + Team.API_BASE + path, {
      method: options.method || "GET",
      headers: { Authorization: "Bearer " + key, ...(options.headers || {}) },
      body: options.body,
      signal: ctrl.signal,
      credentials: "omit",
      cache: "no-store"
    });
  } catch {
    throw new TeamError("network");
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty or non-JSON body */ }
  if (!res.ok) throw new TeamError(codeForStatus(res.status), data && data.mesaj);
  return data || {};
}

async function session() {
  const info = await getLocal(Team.INFO_KEY);
  const key = await getLocal(Team.SECRET_KEY);
  if (!info || !info.server || !key) throw new TeamError("not_connected");
  return { info, key };
}

// Every request made with the stored key goes through here. A 401 means the
// key was revoked: forget it at once, so a dead key is never retried (the
// server rate-limits wrong keys per IP, and an office may share one IP).
async function authed(info, key, path, options) {
  try {
    return await call(info.server, key, path, options);
  } catch (e) {
    if (e.code === "unauthorized") await disconnect();
    throw e;
  }
}

function publicInfo(server, me) {
  return {
    server,
    kisi: me.kisi || null,
    takim: me.takim || null,
    projeler: Array.isArray(me.projeler) ? me.projeler : [],
    connectedAt: Date.now()
  };
}

async function connect(rawKey, rawServer) {
  const key = Team.normalizeKey(rawKey);
  if (!Team.isValidKey(key)) throw new TeamError("bad_key");
  const server = Team.normalizeServer(rawServer || Team.DEFAULT_SERVER);
  if (!server) throw new TeamError("bad_server");
  const me = await call(server, key, "/me");
  const info = publicInfo(server, me);
  await setLocal({ [Team.SECRET_KEY]: key, [Team.INFO_KEY]: info });
  return info;
}

async function disconnect() {
  await removeLocal([Team.SECRET_KEY, Team.INFO_KEY]);
}

// Re-read who I am and which pages I may use (projects can change on the server).
async function refresh() {
  const { info, key } = await session();
  const me = await authed(info, key, "/me");
  const next = { ...publicInfo(info.server, me), connectedAt: info.connectedAt };
  await setLocal({ [Team.INFO_KEY]: next });
  return next;
}

// "Chrome 131" — enough to reproduce a layout bug; the full UA string is not sent.
function browserName() {
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const m = ua.match(/(Edg|OPR|Chrome|Firefox)\/(\d+)/);
  if (!m) return "";
  const names = { Edg: "Edge", OPR: "Opera", Chrome: "Chrome", Firefox: "Firefox" };
  return names[m[1]] + " " + m[2];
}

// { tarayici, genislik, yukseklik }; the size is known only for notes made on the page.
function ortamOf(note) {
  const v = note.viewport || {};
  return {
    tarayici: browserName(),
    genislik: Number.isFinite(v.w) ? Math.round(v.w) : null,
    yukseklik: Number.isFinite(v.h) ? Math.round(v.h) : null
  };
}

function noteText(note) {
  const list = Array.isArray(note.comments) ? note.comments.map((c) => (c.text || "").trim()).filter(Boolean) : [];
  if (list.length) return list.join("\n\n");
  return (note.note || "").trim();
}

async function uploadShot(info, key, id, dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const form = new FormData();
  form.append("dosya", blob, "ekran-goruntusu.png");
  await authed(info, key, `/talepler/${encodeURIComponent(id)}/ekran-goruntusu`, { method: "POST", body: form });
}

// Send one local note (and optionally a screenshot the user has just reviewed).
async function send(noteId, shotDataUrl) {
  const { info, key } = await session();
  const note = (await WLN.getAll()).find((n) => n.id === noteId);
  if (!note) throw new TeamError("unknown");
  const proje = Team.projectFor(info, note.url);
  if (!proje) throw new TeamError("not_allowed"); // never send a page outside the team's projects

  const text = noteText(note).slice(0, NOTE_MAX);
  if (!text) throw new TeamError("empty"); // the server requires a note

  const already = note.team && note.team.sentAt;
  let talep = null;
  if (!already) {
    const res = await authed(info, key, "/talepler", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: note.id,
        kaynak: "eklenti",
        proje_id: proje.id,
        sayfa_adresi: note.url,
        sayfa_basligi: (note.title || "").slice(0, 300),
        secici: (note.selector || "").slice(0, 2000),
        konum: note.quote
          ? {
              quote: note.quote.slice(0, 2000),
              prefix: (note.prefix || "").slice(0, 2000),
              suffix: (note.suffix || "").slice(0, 2000),
              textPos: Math.round(note.textPos || 0)
            }
          : null,
        not: text,
        ortam: ortamOf(note),
        zaman: new Date(note.createdAt || Date.now()).toISOString()
      })
    });
    talep = res.talep || res;
  }

  const meta = {
    ...(note.team || {}),
    sentAt: (note.team && note.team.sentAt) || Date.now(),
    projeId: proje.id,
    projeAd: proje.ad || "",
    durum: (talep && talep.durum) || (note.team && note.team.durum) || "yeni"
  };

  if (shotDataUrl) {
    try {
      await uploadShot(info, key, note.id, shotDataUrl);
      meta.shot = true;
      delete meta.shotFailed;
    } catch (e) {
      meta.shotFailed = true;
      await WLN.setTeamMeta(note.id, meta);
      throw new TeamError(e.code === "too_large" ? "too_large" : "shot");
    }
  }
  await WLN.setTeamMeta(note.id, meta);
  return meta;
}

// The team's requests for one page; also refreshes the status of my own notes.
async function list(url) {
  const { info, key } = await session();
  const proje = Team.projectFor(info, url);
  if (!proje) throw new TeamError("not_allowed");
  const q = new URLSearchParams({ proje_id: String(proje.id), sayfa_adresi: Team.cleanUrl(url) });
  const res = await authed(info, key, "/talepler?" + q.toString());
  const talepler = Array.isArray(res.talepler) ? res.talepler : [];

  const byId = new Map(talepler.map((x) => [x.id, x]));
  const mine = (await WLN.getAll()).filter((n) => n.team && n.team.sentAt && byId.has(n.id));
  for (const n of mine) {
    const durum = byId.get(n.id).durum;
    if (durum && durum !== n.team.durum) await WLN.setTeamMeta(n.id, { ...n.team, durum });
  }
  return { proje, talepler };
}

const HANDLERS = {
  WLN_TEAM_CONNECT: (msg) => connect(msg.key, msg.server).then((info) => ({ info })),
  WLN_TEAM_DISCONNECT: () => disconnect().then(() => ({})),
  WLN_TEAM_REFRESH: () => refresh().then((info) => ({ info })),
  WLN_TEAM_SEND: (msg) => send(msg.noteId, msg.shot).then((team) => ({ team })),
  WLN_TEAM_LIST: (msg) => list(msg.url)
};

// Returns true when the message was a team message (response is async).
export function handleTeamMessage(msg, sender, sendResponse) {
  const handler = msg && HANDLERS[msg.type];
  if (!handler) return false;
  // Only this extension's own pages and content scripts may ask.
  if (!sender || sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: "unknown" });
    return true;
  }
  handler(msg)
    .then((data) => sendResponse({ ok: true, ...data }))
    .catch((e) => sendResponse({ ok: false, error: (e && e.code) || "unknown", message: (e && e.code && e.message !== e.code) ? e.message : "" }));
  return true;
}

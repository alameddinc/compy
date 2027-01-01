// Run: node --test test/team.test.mjs   (all tests: node --test test/*.test.mjs)
// Team mode: address rules (lib/team.js) and the server client (background/team-api.js)
// against a fake chrome.storage and a fake fetch. No network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const store = new Map();
const calls = [];
let respond = () => ({ status: 200, body: {} });

globalThis.chrome = {
  runtime: { id: "ext-id", lastError: null, sendMessage() {} },
  i18n: { getUILanguage: () => "tr" },
  storage: {
    onChanged: { addListener() {} },
    local: {
      get(key, cb) { cb({ [key]: store.get(key) }); },
      set(obj, cb) { for (const k in obj) store.set(k, structuredClone(obj[k])); cb && cb(); },
      remove(keys, cb) { for (const k of [].concat(keys)) store.delete(k); cb && cb(); }
    }
  }
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).startsWith("data:")) return realFetch(url);
  calls.push({ url: String(url), opts });
  const r = respond(String(url), opts);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
};

const { handleTeamMessage } = await import("../src/background/team-api.js");
const Team = globalThis.WLNTeam;
const WLN = globalThis.WLN;

const ask = (msg, sender = { id: "ext-id" }) =>
  new Promise((resolve) => handleTeamMessage(msg, sender, resolve));

const KEY = "ABCD1234EFGH5678";
const SERVER = "https://portal.example.com";
const ME = {
  kisi: { id: "3", ad: "Ayşe" }, takim: { id: "1", ad: "Dijital" },
  projeler: [{ id: "7", ad: "İlan", adres_kaliplari: ["https://ilan.example.com/*"] }]
};

beforeEach(() => { store.clear(); calls.length = 0; respond = () => ({ status: 200, body: {} }); });

test("pattern: prefix, exact, origin is never a prefix match", () => {
  assert.ok(Team.matchPattern("https://ilan.example.com/*", "https://ilan.example.com/a/b?x=1#y"));
  assert.ok(Team.matchPattern("https://ilan.example.com/test/*", "https://ilan.example.com/test/1"));
  assert.ok(!Team.matchPattern("https://ilan.example.com/test/*", "https://ilan.example.com/prod/1"));
  assert.ok(!Team.matchPattern("https://ilan.example.com*", "https://ilan.example.com.evil.net/"));
  assert.ok(!Team.matchPattern("https://ilan.example.com/*", "http://ilan.example.com/"));
  assert.ok(Team.matchPattern("https://ilan.example.com/sayfa", "https://ilan.example.com/sayfa/?q=1"));
  assert.ok(!Team.matchPattern("https://ilan.example.com/sayfa", "https://ilan.example.com/sayfa/alt"));
  assert.ok(!Team.matchPattern("", "https://ilan.example.com/"));
});

test("key and server rules", () => {
  assert.equal(Team.normalizeKey("abcd-1234 efgh-5678"), KEY);
  assert.ok(Team.isValidKey(KEY));
  assert.ok(!Team.isValidKey("ABCD1234"));
  assert.equal(Team.normalizeServer("https://portal.example.com/"), SERVER);
  assert.equal(Team.normalizeServer("http://localhost:5173"), "http://localhost:5173");
  assert.equal(Team.normalizeServer("http://portal.example.com"), "");
  assert.equal(Team.normalizeServer("https://user:pw@portal.example.com"), "");
  assert.equal(Team.normalizeServer("portal.example.com"), SERVER, "no scheme -> https");
  assert.equal(Team.normalizeServer(" Portal.Example.com/ "), SERVER);
  assert.equal(Team.normalizeServer("ftp://portal.example.com"), "");
  assert.equal(Team.normalizeServer("https://"), "");
});

test("no key: nothing is requested", async () => {
  const r = await ask({ type: "WLN_TEAM_LIST", url: "https://ilan.example.com/" });
  assert.deepEqual([r.ok, r.error], [false, "not_connected"]);
  assert.equal(calls.length, 0);
});

test("a bad key or server is rejected before any request", async () => {
  assert.equal((await ask({ type: "WLN_TEAM_CONNECT", key: "short", server: SERVER })).error, "bad_key");
  assert.equal((await ask({ type: "WLN_TEAM_CONNECT", key: KEY, server: "http://portal.example.com" })).error, "bad_server");
  assert.equal(calls.length, 0);
});

test("messages from outside the extension are refused", async () => {
  const r = await ask({ type: "WLN_TEAM_CONNECT", key: KEY, server: SERVER }, { id: "someone-else" });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 0);
});

async function connect() {
  respond = () => ({ status: 200, body: ME });
  const r = await ask({ type: "WLN_TEAM_CONNECT", key: "abcd-1234-efgh-5678", server: SERVER + "/" });
  assert.ok(r.ok);
  calls.length = 0;
}

test("connect stores the key apart from the public info", async () => {
  respond = () => ({ status: 200, body: ME });
  const r = await ask({ type: "WLN_TEAM_CONNECT", key: "abcd-1234-efgh-5678", server: SERVER });
  assert.ok(r.ok);
  assert.equal(calls[0].url, SERVER + "/api/eklenti/compy/me");
  assert.equal(calls[0].opts.headers.Authorization, "Bearer " + KEY);
  assert.equal(store.get(Team.SECRET_KEY), KEY);
  assert.ok(!JSON.stringify(store.get(Team.INFO_KEY)).includes(KEY));
});

test("send: allowed page posts the agreed fields and marks the note", async () => {
  await connect();
  const note = await WLN.add({
    url: "https://ilan.example.com/ilan/5?tab=2", title: "İlan 5", quote: "Fiyat", prefix: "a", suffix: "b",
    textPos: 12, selector: "div#fiyat", comments: [WLN.mkComment("Fiyat yanlış")], viewport: { w: 1280, h: 720.4 }
  });
  const before = (await WLN.getAll())[0].updatedAt;
  respond = () => ({ status: 201, body: { talep: { id: note.id, durum: "yeni" } } });
  const r = await ask({ type: "WLN_TEAM_SEND", noteId: note.id });
  assert.ok(r.ok);
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(Object.keys(body).sort(),
    ["id", "kaynak", "konum", "not", "ortam", "proje_id", "sayfa_adresi", "sayfa_basligi", "secici", "zaman"]);
  assert.deepEqual(Object.keys(body.ortam), ["tarayici", "genislik", "yukseklik"]);
  assert.deepEqual([body.ortam.genislik, body.ortam.yukseklik], [1280, 720]);
  assert.equal(body.proje_id, "7");
  assert.equal(body.not, "Fiyat yanlış");
  assert.deepEqual(body.konum, { quote: "Fiyat", prefix: "a", suffix: "b", textPos: 12 });
  const saved = (await WLN.getAll())[0];
  assert.equal(saved.team.durum, "yeni");
  assert.equal(saved.updatedAt, before, "sending is not a content edit");
});

test("send: a page outside the team's projects never leaves the machine", async () => {
  await connect();
  const note = await WLN.add({ url: "https://banka.example.org/hesap", title: "x", comments: [WLN.mkComment("özel")] });
  const r = await ask({ type: "WLN_TEAM_SEND", noteId: note.id });
  assert.equal(r.error, "not_allowed");
  assert.equal(calls.length, 0);
});

test("send: a note without text is not sent", async () => {
  await connect();
  const note = await WLN.add({ url: "https://ilan.example.com/a", title: "x", quote: "metin" });
  const r = await ask({ type: "WLN_TEAM_SEND", noteId: note.id });
  assert.equal(r.error, "empty");
  assert.equal(calls.length, 0);
});

test("send with screenshot: uploads after the request; a failed upload can be retried", async () => {
  await connect();
  const note = await WLN.add({ url: "https://ilan.example.com/a", title: "x", comments: [WLN.mkComment("bak")] });
  const shot = "data:image/png;base64,iVBORw0KGgo=";
  respond = (url) => url.endsWith("/ekran-goruntusu") ? { status: 500, body: {} } : { status: 201, body: { talep: { durum: "yeni" } } };
  let r = await ask({ type: "WLN_TEAM_SEND", noteId: note.id, shot });
  assert.equal(r.error, "shot");
  assert.equal(calls.length, 2);
  calls.length = 0;
  respond = () => ({ status: 200, body: {} });
  r = await ask({ type: "WLN_TEAM_SEND", noteId: note.id, shot });
  assert.ok(r.ok);
  assert.equal(calls.length, 1, "the request itself is not posted twice");
  assert.ok(calls[0].url.endsWith(`/talepler/${note.id}/ekran-goruntusu`));
  assert.equal((await WLN.getAll())[0].team.shot, true);
});

test("a revoked key is forgotten at once and not retried", async () => {
  await connect();
  respond = () => ({ status: 401, body: { hata: "anahtar_gecersiz" } });
  const r = await ask({ type: "WLN_TEAM_LIST", url: "https://ilan.example.com/a" });
  assert.equal(r.error, "unauthorized");
  assert.equal(store.get(Team.SECRET_KEY), undefined);
  calls.length = 0;
  const again = await ask({ type: "WLN_TEAM_LIST", url: "https://ilan.example.com/a" });
  assert.equal(again.error, "not_connected");
  assert.equal(calls.length, 0);
});

test("list: asks for the clean address and refreshes my notes' status", async () => {
  await connect();
  const note = await WLN.add({ url: "https://ilan.example.com/a?x=1", title: "x", comments: [WLN.mkComment("bak")] });
  await WLN.setTeamMeta(note.id, { sentAt: 1, projeId: "7", durum: "yeni" });
  respond = () => ({ status: 200, body: { talepler: [{ id: note.id, durum: "duzeltildi" }, { id: "baska", durum: "yeni" }] } });
  const r = await ask({ type: "WLN_TEAM_LIST", url: "https://ilan.example.com/a?x=1#h" });
  assert.equal(r.talepler.length, 2);
  const u = new URL(calls[0].url);
  assert.equal(u.searchParams.get("sayfa_adresi"), "https://ilan.example.com/a");
  assert.equal(u.searchParams.get("proje_id"), "7");
  assert.equal((await WLN.getAll())[0].team.durum, "duzeltildi");
});

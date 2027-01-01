/* Compy — team mode helpers (classic script, exposes global `WLNTeam`).
   Team mode is OFF until the user enters a personal key. Without a key Compy
   makes no network requests at all.

   Storage (chrome.storage.local):
     wln_team      public info: { server, kisi, takim, projeler, connectedAt }
     wln_team_key  the personal key — read only by the background worker

   This file holds no network code: every request goes through the background
   worker (background/team-api.js), so the key never enters a page context. */
(function (global) {
  "use strict";

  const INFO_KEY = "wln_team";
  const SECRET_KEY = "wln_team_key";
  const DEFAULT_SERVER = ""; // set once the owner confirms the address; empty = the popup asks for it
  const API_BASE = "/api/eklenti/compy";
  const KEY_LENGTH = 16;

  /* ---------- tiny i18n: Turkish UI language → Turkish, otherwise English ---------- */
  const STR = {
    en: {
      send: "Send", sending: "Sending…", sent: "Sent ✓", retry: "Retry",
      teamKey: "Team key", enterKey: "Enter team key", connect: "Connect", disconnect: "Sign out",
      keyPlaceholder: "XXXX-XXXX-XXXX-XXXX", serverPlaceholder: "Server address",
      otherServer: "Different server",
      notTeamPage: "This page is not in a team project",
      fromTeam: "From the team", noteRequired: "Write a short note first",
      shotNote: "What is wrong here, and what should it be? e.g. The price says 1,250 – it should be 1,520.",
      shotHint: "Enter sends · Shift+Enter for a new line · cover private parts with Redact first", redact: "Redact",
      redactHint: "Drag over anything private before sending",
      hasShot: "screenshot",
      st_yeni: "New", st_alindi: "Received", st_duzeltildi: "Fixed", st_reddedildi: "Rejected",
      err_bad_key: "The key must be 16 letters or digits.",
      err_bad_server: "This server address is not valid.",
      err_unauthorized: "This key is not valid or was revoked.",
      err_not_allowed: "This page is not in any of your team projects.",
      err_too_large: "The screenshot is too large.",
      err_rate: "Too many attempts. Wait a little and try again.",
      err_network: "Could not reach the team server.",
      err_not_connected: "Enter your team key first.",
      err_empty: "There is nothing to send: write a note first.",
      err_shot: "The note was sent, but the screenshot could not be uploaded. Try again.",
      err_unknown: "Something went wrong."
    },
    tr: {
      send: "Gönder", sending: "Gönderiliyor…", sent: "Gönderildi ✓", retry: "Tekrar dene",
      teamKey: "Takım anahtarı", enterKey: "Takım anahtarı gir", connect: "Bağlan", disconnect: "Çıkış",
      keyPlaceholder: "XXXX-XXXX-XXXX-XXXX", serverPlaceholder: "Sunucu adresi",
      otherServer: "Farklı sunucu",
      notTeamPage: "Bu sayfa bir takım projesinde değil",
      fromTeam: "Takımdan", noteRequired: "Önce kısa bir not yaz",
      shotNote: "Burada ne yanlış, ne olmalı? Örn: Fiyat 1.250 TL yazıyor, 1.520 TL olmalı.",
      shotHint: "Enter gönderir · Shift+Enter yeni satır · gizli yerleri önce Karart ile kapat", redact: "Karart",
      redactHint: "Göndermeden önce gizli kalması gereken yerlerin üstünü çiz",
      hasShot: "ekran görüntüsü",
      st_yeni: "Yeni", st_alindi: "Alındı", st_duzeltildi: "Düzeltildi", st_reddedildi: "Reddedildi",
      err_bad_key: "Anahtar 16 harf ya da rakam olmalı.",
      err_bad_server: "Bu sunucu adresi geçerli değil.",
      err_unauthorized: "Bu anahtar geçersiz ya da iptal edilmiş.",
      err_not_allowed: "Bu sayfa takım projelerinden birinde değil.",
      err_too_large: "Ekran görüntüsü çok büyük.",
      err_rate: "Çok fazla deneme yapıldı. Biraz bekleyip yeniden dene.",
      err_network: "Takım sunucusuna ulaşılamadı.",
      err_not_connected: "Önce takım anahtarını gir.",
      err_empty: "Gönderilecek bir şey yok: önce not yaz.",
      err_shot: "Not gönderildi ama ekran görüntüsü yüklenemedi. Yeniden dene.",
      err_unknown: "Bir şeyler ters gitti."
    }
  };

  function lang() {
    let l = "";
    try { l = chrome.i18n.getUILanguage(); } catch { /* not available here */ }
    if (!l && typeof navigator !== "undefined") l = navigator.language || "";
    return /^tr\b/i.test(l) ? "tr" : "en";
  }
  function t(key) {
    return STR[lang()][key] || STR.en[key] || key;
  }
  function statusLabel(durum) {
    return t("st_" + (durum || "yeni"));
  }
  function errorText(code) {
    return t("err_" + code) === "err_" + code ? t("err_unknown") : t("err_" + code);
  }

  /* ---------- key / server / address rules ---------- */

  // "abcd-efgh 1234…" -> "ABCDEFGH1234…"
  function normalizeKey(raw) {
    return String(raw || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  }
  function isValidKey(key) {
    return new RegExp("^[0-9A-Z]{" + KEY_LENGTH + "}$").test(key);
  }

  // Returns a clean origin (+ optional path prefix) or "" when not acceptable.
  // An address typed without a scheme ("portal.example.com") gets https://.
  // Plain http is accepted only for a local test server, and must be typed out.
  function normalizeServer(raw) {
    let s = String(raw || "").trim();
    if (!s) return "";
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
    let u;
    try { u = new URL(s); } catch { return ""; }
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return "";
    if (u.username || u.password) return "";
    return u.origin + u.pathname.replace(/\/+$/, "");
  }

  // Query and hash are dropped before matching (same rule as WLN.urlKey).
  function cleanUrl(url) {
    try { const u = new URL(url); return u.origin + u.pathname; } catch { return ""; }
  }

  // Pattern = an address, optionally ending in `*` (prefix match).
  // The origin must match exactly, so `https://a.com*` never matches
  // `https://a.com.evil.net/`.
  function matchPattern(pattern, url) {
    const target = cleanUrl(url);
    let p = String(pattern || "").trim();
    if (!target || !p) return false;
    const wild = p.endsWith("*");
    if (wild) p = p.slice(0, -1);
    let pu, tu;
    try { pu = new URL(p); tu = new URL(target); } catch { return false; }
    if (pu.origin !== tu.origin) return false;
    const pPath = pu.pathname, tPath = tu.pathname;
    if (wild) return tPath.startsWith(pPath);
    const strip = (x) => x.replace(/\/+$/, "");
    return strip(tPath) === strip(pPath);
  }

  function projectFor(info, url) {
    if (!info || !Array.isArray(info.projeler)) return null;
    for (const proje of info.projeler) {
      const kaliplar = Array.isArray(proje.adres_kaliplari) ? proje.adres_kaliplari : [];
      if (kaliplar.some((k) => matchPattern(k, url))) return proje;
    }
    return null;
  }

  /* ---------- storage (public info only) ---------- */

  function getInfo() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(INFO_KEY, (r) => { void chrome.runtime.lastError; resolve((r && r[INFO_KEY]) || null); });
      } catch { resolve(null); }
    });
  }
  function onChanged(cb) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[INFO_KEY]) cb(changes[INFO_KEY].newValue || null);
    });
  }

  // Ask the background worker to do a team request. Always resolves to
  // { ok: true, ... } or { ok: false, error: "<code>", message? }.
  function request(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          if (chrome.runtime.lastError || !r) return resolve({ ok: false, error: "unknown" });
          resolve(r);
        });
      } catch { resolve({ ok: false, error: "unknown" }); }
    });
  }

  global.WLNTeam = {
    INFO_KEY, SECRET_KEY, DEFAULT_SERVER, API_BASE, KEY_LENGTH,
    t, statusLabel, errorText,
    normalizeKey, isValidKey, normalizeServer, cleanUrl, matchPattern, projectFor,
    getInfo, onChanged, request
  };
})(typeof window !== "undefined" ? window : globalThis);

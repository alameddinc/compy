/* Compy — interface strings for the popup, the in-page UI and the screenshot
   overlay. Turkish browser → Turkish, everything else → English.
   Classic script: exposes a global `WLNI18n`. No network, no storage. */
(function (global) {
  "use strict";

  const STR = {
    en: {
      /* popup: header + main actions */
      shot: "Screenshot", shotSubTeam: "Mark it up and send", shotSubLocal: "Mark it up and save",
      pageNote: "Page note", pageNoteSub: "About the whole page",
      board: "All notes", boardTitle: "Open all notes",
      copyAi: "Copy for AI", copyAiTitle: "Copy this site's new and changed notes for your AI",
      thisPage: "This page",
      notesOne: "1 note", notesMany: "{n} notes",
      lost: "{n} lost", lostTitle: "Highlights that are not visible on the page right now",
      filter: "Search notes…",
      /* popup: list */
      emptyTitle: "No notes on this page yet",
      step1: "Select some text on the page", step2: "Write what is wrong",
      step3Team: "Press Send", step3Local: "Press Done",
      emptyOr: "Or use the screenshot button above.",
      elsewhere: "Elsewhere on this site", nothingHere: "Nothing on this page yet",
      noMatch: "No notes match “{q}”.",
      pageNoteTag: "PAGE NOTE", noNoteYet: "No note yet — click to add",
      notOnPage: "not on page", notesCount: "{n} notes",
      edit: "Edit", del: "Delete", delConfirm: "Delete?", open: "Open this page",
      save: "Save", addAnother: "+ Add another note", writeNote: "Write a note…", anotherNote: "Another note…",
      remove: "Remove",
      justNow: "just now", mAgo: "{n}m ago", hAgo: "{n}h ago", dAgo: "{n}d ago",
      /* popup: shortcuts */
      scNone: "Keyboard shortcuts are not set.", scSet: "Set them up",
      scHighlight: "highlight", scPage: "page note", scShot: "screenshot", scBoard: "all notes",
      /* popup: toasts */
      tNoNotes: "No notes on this site", tNothingNew: "Nothing new since v{v}",
      tClipboard: "Clipboard blocked — open All notes to export",
      tCopied: "Copied v{v} · {n} new since v{s}",
      /* popup: team */
      teamTitle: "Share with your team", teamSub: "Got a team key? Enter it and your notes reach the team.",
      teamEnter: "Enter key",
      serverLabel: "Server address", serverHelp: "The address your team gave you",
      keyLabel: "Team key", keyHelp: "16 letters and digits",
      cancel: "Cancel", connecting: "Connecting…",
      tracked: "Followed by your team",
      /* in-page toolbar + editor */
      tbNote: "Write note", tbNoteTitle: "Highlight and write a note",
      edPlaceholder: "Add a note…", edPlaceholderTeam: "What is wrong, and what should it be?",
      edPageLabel: "Page note — about the whole page",
      done: "Done", delHighlight: "Delete",
      edGoesTo: "Goes to: {p}",
      /* screenshot overlay */
      dialog: "Mark up the screenshot",
      box: "Box", arrow: "Arrow", text: "Text", undo: "Undo",
      download: "Download", copy: "Copy", saveShot: "Save", close: "Close", color: "Colour",
      hintDraw: "Drag to draw", hintText: "Click to place text",
      copied: "Copied", saved: "Saved", downloaded: "Downloaded", failed: "Could not do that"
    },
    tr: {
      shot: "Ekran görüntüsü", shotSubTeam: "İşaretle ve gönder", shotSubLocal: "İşaretle ve kaydet",
      pageNote: "Sayfa notu", pageNoteSub: "Sayfanın geneli için",
      board: "Tüm notlar", boardTitle: "Tüm notları aç",
      copyAi: "AI için kopyala", copyAiTitle: "Bu sitedeki yeni ve değişen notları AI için kopyala",
      thisPage: "Bu sayfa",
      notesOne: "1 not", notesMany: "{n} not",
      lost: "{n} kayıp", lostTitle: "Şu an sayfada görünmeyen işaretler",
      filter: "Notlarda ara…",
      emptyTitle: "Bu sayfada henüz not yok",
      step1: "Sayfada bir yazıyı seç", step2: "Neyin yanlış olduğunu yaz",
      step3Team: "Gönder'e bas", step3Local: "Bitti'ye bas",
      emptyOr: "Ya da yukarıdaki ekran görüntüsü düğmesini kullan.",
      elsewhere: "Bu sitenin diğer sayfalarında", nothingHere: "Bu sayfada henüz bir şey yok",
      noMatch: "“{q}” ile eşleşen not yok.",
      pageNoteTag: "SAYFA NOTU", noNoteYet: "Not yok — eklemek için tıkla",
      notOnPage: "sayfada bulunamadı", notesCount: "{n} not",
      edit: "Düzenle", del: "Sil", delConfirm: "Silinsin mi?", open: "Bu sayfayı aç",
      save: "Kaydet", addAnother: "+ Bir not daha ekle", writeNote: "Bir not yaz…", anotherNote: "Bir not daha…",
      remove: "Kaldır",
      justNow: "az önce", mAgo: "{n} dk önce", hAgo: "{n} sa önce", dAgo: "{n} gün önce",
      scNone: "Klavye kısayolları atanmamış.", scSet: "Ayarla",
      scHighlight: "işaretle", scPage: "sayfa notu", scShot: "görüntü", scBoard: "tüm notlar",
      tNoNotes: "Bu sitede not yok", tNothingNew: "v{v} sürümünden beri yeni bir şey yok",
      tClipboard: "Pano engellendi — dışa aktarmak için Tüm notlar'ı aç",
      tCopied: "v{v} kopyalandı · v{s} sürümünden beri {n} yeni",
      teamTitle: "Takımınla paylaş", teamSub: "Takım anahtarın varsa gir, notların ekibe ulaşsın.",
      teamEnter: "Anahtar gir",
      serverLabel: "Sunucu adresi", serverHelp: "Takımının sana verdiği adres",
      keyLabel: "Takım anahtarı", keyHelp: "16 harf ve rakam",
      cancel: "Vazgeç", connecting: "Bağlanıyor…",
      tracked: "Takımın takip ediyor",
      tbNote: "Not yaz", tbNoteTitle: "İşaretle ve not yaz",
      edPlaceholder: "Not ekle…", edPlaceholderTeam: "Ne yanlış, ne olmalı?",
      edPageLabel: "Sayfa notu — sayfanın geneli için",
      done: "Bitti", delHighlight: "Sil",
      edGoesTo: "Gideceği yer: {p}",
      dialog: "Ekran görüntüsünü işaretle",
      box: "Kutu", arrow: "Ok", text: "Yazı", undo: "Geri al",
      download: "İndir", copy: "Kopyala", saveShot: "Kaydet", close: "Kapat", color: "Renk",
      hintDraw: "Çizmek için sürükle", hintText: "Yazı eklemek için tıkla",
      copied: "Kopyalandı", saved: "Kaydedildi", downloaded: "İndirildi", failed: "Yapılamadı"
    }
  };

  function lang() {
    let l = "";
    try { l = chrome.i18n.getUILanguage(); } catch { /* not available here */ }
    if (!l && typeof navigator !== "undefined") l = navigator.language || "";
    return /^tr\b/i.test(l) ? "tr" : "en";
  }

  // t("notesMany", { n: 3 }) -> "3 notes"
  function t(key, vars) {
    let s = STR[lang()][key];
    if (s == null) s = STR.en[key];
    if (s == null) return key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k]))) : s;
  }

  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return t("justNow");
    const m = Math.floor(s / 60); if (m < 60) return t("mAgo", { n: m });
    const h = Math.floor(m / 60); if (h < 24) return t("hAgo", { n: h });
    const d = Math.floor(h / 24); if (d < 30) return t("dAgo", { n: d });
    return new Date(ts).toLocaleDateString(lang());
  }

  // "⌥⇧S" (macOS) or "Alt+Shift+S" as Chrome reports it -> readable keys.
  function keys(shortcut) {
    if (!shortcut) return [];
    if (shortcut.includes("+")) return shortcut.split("+").map((k) => k.trim()).filter(Boolean);
    return [...shortcut];
  }

  global.WLNI18n = { STR, lang, t, timeAgo, keys };
})(typeof window !== "undefined" ? window : globalThis);

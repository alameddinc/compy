// Run: node --test test/i18n.test.mjs
// Interface strings (lib/i18n.js): both languages carry the same keys, and
// placeholders are filled in.
import { test } from "node:test";
import assert from "node:assert/strict";

let uiLang = "tr";
globalThis.chrome = { i18n: { getUILanguage: () => uiLang } };
await import("../src/lib/i18n.js");
const I = globalThis.WLNI18n;

test("Turkish and English have the same keys, none empty", () => {
  const en = Object.keys(I.STR.en).sort();
  const tr = Object.keys(I.STR.tr).sort();
  assert.deepEqual(tr, en);
  for (const l of ["en", "tr"]) for (const k of en) assert.ok(I.STR[l][k].trim(), `${l}.${k}`);
});

test("both languages use the same placeholders", () => {
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const k of Object.keys(I.STR.en)) assert.equal(ph(I.STR.tr[k]), ph(I.STR.en[k]), k);
});

test("language follows the browser; anything but Turkish is English", () => {
  uiLang = "tr-TR"; assert.equal(I.t("done"), "Bitti");
  uiLang = "de"; assert.equal(I.t("done"), "Done");
  uiLang = "tr";
});

test("placeholders are filled; unknown keys come back as-is", () => {
  assert.equal(I.t("notesMany", { n: 3 }), "3 not");
  assert.equal(I.t("no_such_key"), "no_such_key");
});

test("shortcut strings split into keys on macOS and elsewhere", () => {
  assert.deepEqual(I.keys("⌥⇧S"), ["⌥", "⇧", "S"]);
  assert.deepEqual(I.keys("Alt+Shift+S"), ["Alt", "Shift", "S"]);
  assert.deepEqual(I.keys(""), []);
});

/* Compy — background service worker (module).
   Commands, context menus, per-tab badge, team-mode requests. */

import { handleTeamMessage } from "./team-api.js";

const DASHBOARD_URL = chrome.runtime.getURL("dashboard/dashboard.html");
const WELCOME_URL = chrome.runtime.getURL("welcome/welcome.html");
const CONTENT_FILES = ["lib/store.js", "lib/i18n.js", "lib/team.js", "content/anchor.js", "content/highlighter.js", "content/annotate.js", "content/content.js"];

function openDashboard() {
  chrome.tabs.create({ url: DASHBOARD_URL });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function sendToTab(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg).catch(() => {});
}

// Capture the visible area of `tab` and hand the PNG to its content script's
// annotator. Content hides its own floating UI first (WLN_PRE_CAPTURE) so the
// toolbar/editor don't end up in the shot.
async function captureAndAnnotate(tab) {
  if (!tab || !tab.id || !/^https?:/.test(tab.url || "")) return;
  await ensureInjected(tab.id, tab.url);
  await sendToTab(tab.id, { type: "WLN_PRE_CAPTURE" });
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    if (dataUrl) sendToTab(tab.id, { type: "WLN_ANNOTATE", dataUrl });
  } catch (e) {
    /* captureVisibleTab throws on chrome:// pages, the store, etc. — ignore. */
  }
}

// Inject the content script on demand (fixes tabs opened before install /
// pages that loaded before the extension was ready). Safe to call repeatedly:
// the content script guards against double-init.
async function ensureInjected(tabId, url) {
  if (!tabId) return false;
  if (url && !/^https?:/.test(url)) return false; // skip chrome://, file://, etc.
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ["content/content.css"] });
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
    return true;
  } catch (e) {
    return false;
  }
}

/* ---- install: context menus + inject into already-open tabs ---- */
chrome.runtime.onInstalled.addListener((details) => {
  // First install → open the welcome / how-it-works page.
  if (details.reason === "install") chrome.tabs.create({ url: WELCOME_URL });
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "wln-highlight", title: "Highlight selection", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "wln-highlight-note", title: "Highlight + add note", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "wln-page-note", title: "Add a page note (no highlight)", contexts: ["page", "all"] });
    chrome.contextMenus.create({ id: "wln-screenshot", title: "Screenshot & annotate", contexts: ["page", "all"] });
    chrome.contextMenus.create({ id: "wln-sep", type: "separator", contexts: ["all"] });
    chrome.contextMenus.create({ id: "wln-dashboard", title: "Open Compy dashboard", contexts: ["all"] });
  });
  chrome.tabs.query({ url: ["http://*/*", "https://*/*"] }, (tabs) => {
    for (const t of tabs) ensureInjected(t.id, t.url);
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "wln-dashboard") return openDashboard();
  if (!tab || !tab.id) return;
  if (info.menuItemId === "wln-screenshot") return captureAndAnnotate(tab);
  await ensureInjected(tab.id, tab.url);
  if (info.menuItemId === "wln-highlight") sendToTab(tab.id, { type: "WLN_HIGHLIGHT", withNote: false });
  if (info.menuItemId === "wln-highlight-note") sendToTab(tab.id, { type: "WLN_HIGHLIGHT", withNote: true });
  if (info.menuItemId === "wln-page-note") sendToTab(tab.id, { type: "WLN_ADD_PAGE_NOTE" });
});

/* ---- keyboard commands ---- */
chrome.commands.onCommand.addListener(async (command) => {
  if (command === "open-dashboard") return openDashboard();
  const tab = await activeTab();
  if (!tab || !tab.id) return;
  if (command === "capture-screenshot") return captureAndAnnotate(tab);
  await ensureInjected(tab.id, tab.url);
  if (command === "highlight-selection") sendToTab(tab.id, { type: "WLN_HIGHLIGHT", withNote: false });
  if (command === "highlight-with-note") sendToTab(tab.id, { type: "WLN_HIGHLIGHT", withNote: true });
  if (command === "add-page-note") sendToTab(tab.id, { type: "WLN_ADD_PAGE_NOTE" });
});

/* ---- per-tab badge (orphans in red, else total count) ---- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (handleTeamMessage(msg, sender, sendResponse)) return true; // async response
  if (msg.type === "WLN_BADGE" && sender.tab && sender.tab.id != null) {
    const tabId = sender.tab.id;
    const orphans = msg.orphans || 0;
    const total = msg.total || 0;
    if (orphans > 0) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#ef4444" });
      chrome.action.setBadgeText({ tabId, text: String(orphans) });
    } else if (total > 0) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#6d28d9" });
      chrome.action.setBadgeText({ tabId, text: String(total) });
    } else {
      chrome.action.setBadgeText({ tabId, text: "" });
    }
  }
  if (msg.type === "WLN_OPEN_DASHBOARD") openDashboard();
  if (msg.type === "WLN_SCREENSHOT") {
    (async () => { await captureAndAnnotate(await activeTab()); sendResponse({ ok: true }); })();
    return true; // async response
  }
  if (msg.type === "WLN_ENSURE") {
    ensureInjected(msg.tabId, msg.url).then((ok) => sendResponse({ ok }));
    return true; // async response
  }
});

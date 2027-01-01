/* Compy — popup: notes for the current page, incl. orphaned highlights. */
(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const listEl = $("#list");
  let tab = null;
  let pageUrl = "";      // resolved current-page URL (tab or content script)
  let pageKey = "";      // urlKey(pageUrl)
  let notes = [];        // on THIS page: {...note, orphaned}
  let siteNotes = [];    // same origin, other pages
  let hasContent = false;
  let filter = "";
  let teamInfo = null;   // { server, kisi, takim, projeler } when a key is entered
  let teamProj = null;   // team project the current page belongs to
  let teamItems = [];    // this page's requests from teammates (server)
  let teamError = "";
  const T = WLNTeam;

  // The popup closes whenever it loses focus (e.g. switching tabs to copy the
  // key), so what was typed into the connect form is kept for this browser
  // session — in memory only (storage.session), never written to disk.
  const DRAFT_KEY = "wln_team_draft";
  let draft = null; // { server, key }
  const draftArea = chrome.storage.session || null;
  function loadDraft() {
    return new Promise((resolve) => {
      if (!draftArea) return resolve(null);
      draftArea.get(DRAFT_KEY, (r) => { void chrome.runtime.lastError; resolve((r && r[DRAFT_KEY]) || null); });
    });
  }
  function saveDraft(next) {
    draft = next;
    if (!draftArea) return;
    if (next && (next.server || next.key)) draftArea.set({ [DRAFT_KEY]: next });
    else draftArea.remove(DRAFT_KEY);
  }

  const ICON = {
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',
    ghost: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 10h.01M15 10h.01M4 20V10a8 8 0 0 1 16 0v10l-3-2-2 2-3-2-3 2-2-2Z"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>'
  };

  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24); if (d < 30) return `${d}d ago`;
    return new Date(ts).toLocaleDateString();
  }
  const esc = (s) => (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function sendTab(msg) {
    return new Promise((resolve) => {
      if (!tab) return resolve(null);
      chrome.tabs.sendMessage(tab.id, msg, (r) => { void chrome.runtime.lastError; resolve(r); });
    });
  }

  function ensureInjected() {
    return new Promise((resolve) => {
      if (!tab) return resolve();
      chrome.runtime.sendMessage({ type: "WLN_ENSURE", tabId: tab.id, url: tab.url }, () => {
        void chrome.runtime.lastError; resolve();
      });
    });
  }

  async function load() {
    await WLN.loadColors();
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    await ensureInjected();
    const state = await sendTab({ type: "WLN_GET_STATE" });
    const live = state && Array.isArray(state.notes) ? state.notes : null;
    hasContent = !!live;

    // Resolve the current page URL from the most reliable source available:
    // the content script knows its own location; otherwise the tab.
    pageUrl = (state && state.url) || tab?.url || "";
    pageKey = WLN.urlKey(pageUrl);
    const origin = WLN.originOf(pageUrl);

    $("#pageTitle").textContent = (state && state.title) || tab?.title || "This page";
    try { $("#pageHost").textContent = new URL(pageUrl).host; } catch { $("#pageHost").textContent = ""; }

    const all = (await WLN.getAll()).filter((n) => !n.archivedAt); // hide archived
    const byUpdated = (a, b) => b.updatedAt - a.updatedAt;

    // On THIS page: prefer live notes (orphan-aware); else match from storage.
    if (live && live.length) {
      notes = live.filter((n) => !n.archivedAt);
    } else {
      notes = all.filter((n) => WLN.urlKey(n.url) === pageKey).map((n) => ({ ...n, orphaned: false }));
    }
    const onIds = new Set(notes.map((n) => n.id));

    // Same site, other pages — so nothing is ever hidden just because the
    // exact URL differs (query params, SPA routes, re-anchor misses).
    siteNotes = origin
      ? all.filter((n) => !onIds.has(n.id) && (n.origin || WLN.originOf(n.url)) === origin && WLN.urlKey(n.url) !== pageKey)
      : [];

    notes.sort(byUpdated);
    siteNotes.sort(byUpdated);
    render();
    loadTeam();
  }

  /* ---------- team mode ---------- */

  async function loadTeam() {
    teamInfo = await T.getInfo();
    teamProj = teamInfo ? T.projectFor(teamInfo, pageUrl) : null;
    teamItems = [];
    teamError = "";
    draft = teamInfo ? null : await loadDraft();
    renderTeamBar();
    render();
    if (!teamInfo) return;

    // Projects can change on the server; a revoked key drops us back to local-only.
    const fresh = await T.request({ type: "WLN_TEAM_REFRESH" });
    if (fresh.ok) {
      teamInfo = fresh.info;
      teamProj = T.projectFor(teamInfo, pageUrl);
    } else if (fresh.error === "unauthorized") {
      teamInfo = null; teamProj = null;
      teamError = T.errorText("unauthorized");
      renderTeamBar(); render();
      return;
    }
    if (teamProj) {
      const r = await T.request({ type: "WLN_TEAM_LIST", url: pageUrl });
      if (r.ok) {
        teamItems = r.talepler || [];
        await reloadState(); // statuses of my own notes may have changed
      } else {
        teamError = T.errorText(r.error);
      }
    }
    renderTeamBar();
    render();
  }

  function renderTeamBar(formOpen) {
    const bar = $("#team");
    bar.hidden = false;
    const err = teamError ? `<div class="team-err">${esc(teamError)}</div>` : "";

    if (!teamInfo) {
      if (!formOpen && !teamError && !draft) {
        bar.innerHTML = `<button id="teamOpen" class="team-link">${esc(T.t("enterKey"))}</button>`;
        $("#teamOpen").addEventListener("click", () => renderTeamBar(true));
        return;
      }
      bar.innerHTML = `
        <form id="teamForm" class="team-form">
          <input id="teamServer" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(T.t("serverPlaceholder"))}" aria-label="${esc(T.t("serverPlaceholder"))}" value="${esc(T.DEFAULT_SERVER)}" ${T.DEFAULT_SERVER ? "hidden" : ""} />
          <input id="teamKey" type="text" autocomplete="off" spellcheck="false" maxlength="24" placeholder="${esc(T.t("keyPlaceholder"))}" aria-label="${esc(T.t("teamKey"))}" />
          <button class="btn btn-primary btn-sm" type="submit">${esc(T.t("connect"))}</button>
        </form>
        ${T.DEFAULT_SERVER ? `<button id="teamOther" class="team-link team-other">${esc(T.t("otherServer"))}</button>` : ""}${err}`;
      // Bring back whatever was typed before the popup last closed.
      if (draft) {
        if (draft.server) { $("#teamServer").value = draft.server; $("#teamServer").hidden = false; }
        if (draft.key) $("#teamKey").value = draft.key;
      }
      const remember = () => saveDraft({ server: $("#teamServer").value.trim(), key: $("#teamKey").value.trim() });
      $("#teamServer").addEventListener("input", remember);
      $("#teamKey").addEventListener("input", remember);
      // Focus the first field that is still empty.
      (($("#teamServer").hidden || $("#teamServer").value) ? $("#teamKey") : $("#teamServer")).focus();
      // The server address is pre-filled; only a team with its own server needs to see it.
      const other = $("#teamOther");
      if (other) other.addEventListener("click", () => { $("#teamServer").hidden = false; other.remove(); $("#teamServer").focus(); });
      $("#teamForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector("button");
        btn.disabled = true;
        const r = await T.request({ type: "WLN_TEAM_CONNECT", key: $("#teamKey").value, server: $("#teamServer").value });
        if (r.ok) { teamError = ""; saveDraft(null); return loadTeam(); }
        teamError = T.errorText(r.error);
        remember();
        renderTeamBar(true); // re-renders with the draft filled back in
      });
      return;
    }

    const who = [teamInfo.takim && teamInfo.takim.ad, teamInfo.kisi && teamInfo.kisi.ad].filter(Boolean).join(" · ");
    const where = teamProj
      ? `<span class="pill team-on">${esc(teamProj.ad || "")}</span>`
      : `<span class="team-off">${esc(T.t("notTeamPage"))}</span>`;
    bar.innerHTML = `
      <div class="team-row">
        <div class="team-who" title="${esc(teamInfo.server || "")}">${esc(who)}</div>
        ${where}
        <button id="teamOut" class="team-link">${esc(T.t("disconnect"))}</button>
      </div>${err}`;
    $("#teamOut").addEventListener("click", async () => {
      await T.request({ type: "WLN_TEAM_DISCONNECT" });
      teamError = ""; saveDraft(null);
      loadTeam();
    });
  }

  function statusPill(durum) {
    return `<span class="st st-${esc(durum || "yeni")}">${esc(T.statusLabel(durum))}</span>`;
  }

  async function sendNote(n, btn) {
    btn.disabled = true;
    const r = await T.request({ type: "WLN_TEAM_SEND", noteId: n.id });
    if (r.ok) { teamError = ""; await reloadState(); }
    else { teamError = T.errorText(r.error); btn.disabled = false; }
    renderTeamBar();
  }

  // A teammate's request on this page (read-only here; replies and status
  // changes happen on the team page).
  function teamCard(x) {
    const el = document.createElement("div");
    el.className = "card card-team";
    const quote = x.konum && x.konum.quote ? `<div class="card-quote">${esc(x.konum.quote)}</div>` : "";
    const replies = (Array.isArray(x.cevaplar) ? x.cevaplar : []).map((c) =>
      `<div class="card-reply"><b>${esc((c.yazan && c.yazan.ad) || "")}</b> ${esc(c.metin || "")}</div>`).join("");
    const when = Date.parse(x.zaman || x.sunucu_zamani || "");
    el.innerHTML = `
      <div class="card-rail" style="background:var(--primary)"></div>
      <div class="card-body">
        ${quote}
        <div class="card-note">${esc(x.not || "")}</div>
        ${replies}
        <div class="card-meta">
          ${statusPill(x.durum)}
          <span class="card-time">${esc((x.yazan && x.yazan.ad) || "")}</span>
          ${x.ekran_goruntusu ? `<span class="card-time">${esc(T.t("hasShot"))}</span>` : ""}
          ${when ? `<span class="card-time">${timeAgo(when)}</span>` : ""}
        </div>
      </div>`;
    return el;
  }

  const hostOf = (u) => { try { return new URL(u).host; } catch { return ""; } };

  function counts() {
    const orphans = notes.filter((n) => n.orphaned).length;
    const el = $("#counts");
    el.innerHTML = "";
    if (notes.length) el.insertAdjacentHTML("beforeend", `<span class="pill">${notes.length} note${notes.length > 1 ? "s" : ""}</span>`);
    if (orphans) el.insertAdjacentHTML("beforeend", `<span class="pill warn" title="Highlights not currently visible on the page">${ICON.ghost} ${orphans} lost</span>`);
  }

  function matches(n) {
    if (!filter) return true;
    const q = filter.toLowerCase();
    return (n.quote || "").toLowerCase().includes(q)
      || commentsOf(n).join(" ").toLowerCase().includes(q)
      || (n.title || "").toLowerCase().includes(q);
  }

  function divider(label, count) {
    const d = document.createElement("div");
    d.className = "list-divider";
    d.innerHTML = `<span>${esc(label)}</span><span class="ld-count">${count}</span>`;
    return d;
  }

  function render() {
    counts();
    $("#searchWrap").hidden = (notes.length + siteNotes.length) < 4;

    const onShown = notes.filter(matches);
    const siteShown = siteNotes.filter(matches);

    // Teammates' requests: everything on the server that isn't one of my own notes here.
    const ownIds = new Set(notes.map((n) => String(n.id).toLowerCase()));
    const teamShown = teamProj ? teamItems.filter((x) => !ownIds.has(String(x.id).toLowerCase())) : [];

    if (!notes.length && !siteNotes.length && !teamShown.length) return renderEmpty();

    listEl.innerHTML = "";
    if (onShown.length) {
      for (const n of onShown) listEl.appendChild(card(n));
    } else if (notes.length === 0 && siteShown.length && !filter) {
      listEl.appendChild(divider("Nothing highlighted on this page yet", ""));
    }
    if (siteShown.length) {
      listEl.appendChild(divider("Elsewhere on this site", siteShown.length));
      for (const n of siteShown) listEl.appendChild(card(n, true));
    }
    if (teamShown.length) {
      listEl.appendChild(divider(T.t("fromTeam"), teamShown.length));
      for (const x of teamShown) listEl.appendChild(teamCard(x));
    }
    if (!onShown.length && !siteShown.length && !teamShown.length) {
      listEl.innerHTML = `<div class="empty"><p>No notes match “${esc(filter)}”.</p></div>`;
    }
  }

  function renderEmpty() {
    listEl.innerHTML = `
      <div class="empty">
        <div class="empty-ico">
          <svg viewBox="0 0 24 24" width="46" height="46" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
        </div>
        <h3>No notes on this page yet</h3>
        <p>Select any text, then pick a color or add a note.</p>
        <div class="hintrow">
          <span class="hint"><kbd>Alt</kbd><kbd>⇧</kbd><kbd>H</kbd> highlight the selection</span>
          <span class="hint"><kbd>Alt</kbd><kbd>⇧</kbd><kbd>N</kbd> highlight and add a note</span>
        </div>
      </div>`;
  }

  function commentsOf(n) {
    if (Array.isArray(n.comments) && n.comments.length) return n.comments.map((c) => c.text).filter((t) => t && t.trim());
    return n.note && n.note.trim() ? [n.note] : [];
  }

  function card(n, external) {
    const color = WLN.COLORS[n.color] || WLN.COLORS[WLN.DEFAULT_COLOR];
    const isPage = n.type === "page" || !n.quote;
    const comments = commentsOf(n);
    const el = document.createElement("div");
    el.className = external ? "card card-ext" : "card";
    el.dataset.id = n.id;
    const head = isPage
      ? `<div class="card-quote"><span class="tag-page">PAGE NOTE</span></div>`
      : `<div class="card-quote">${esc(n.quote)}</div>`;
    const body = comments.length
      ? comments.map((c, i) => `<div class="card-note">${i > 0 ? '<span class="cnum">' + (i + 1) + '</span>' : ""}${esc(c)}</div>`).join("")
      : `<div class="card-note" style="font-style:italic;color:var(--text-3)">No note yet — click to add</div>`;
    const where = external
      ? `<span class="card-time card-where" title="${esc(n.url)}">${ICON.ext} ${esc(n.title || hostOf(n.url))}</span>`
      : "";
    const tagRow = `<div class="card-tags"><span class="ntag" style="background:${color.hl};color:${color.ink}">${esc(color.label)}</span></div>`;
    el.innerHTML = `
      <div class="card-rail" style="background:${color.dot}"></div>
      <div class="card-body">
        ${head}
        ${body}
        ${tagRow}
        <div class="card-meta">
          ${where}
          ${n.team && n.team.sentAt ? statusPill(n.team.durum) : ""}
          ${n.orphaned ? `<span class="tag-orphan">${ICON.ghost} not on page</span>` : ""}
          ${comments.length > 1 ? `<span class="card-time">${comments.length} notes</span>` : ""}
          <span class="card-time">${timeAgo(n.updatedAt)}</span>
        </div>
      </div>
      <div class="card-actions">
        ${external
          ? `<button class="mini" data-act="open" title="Open this page" aria-label="Open">${ICON.ext}</button>`
          : `<button class="mini" data-act="edit" title="Edit notes" aria-label="Edit">${ICON.edit}</button>`}
        ${!external && teamProj && !(n.team && n.team.sentAt) && comments.length
          ? `<button class="mini send" data-act="send" title="${esc(T.t("send"))}" aria-label="${esc(T.t("send"))}">${ICON.send}</button>` : ""}
        <button class="mini danger" data-act="del" title="Delete" aria-label="Delete">${ICON.trash}</button>
      </div>`;

    el.addEventListener("click", async (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "del") return del(n.id, el);
      if (act === "send") return sendNote(n, e.target.closest("[data-act]"));
      if (external || act === "open") {
        // Off-page note: navigate to its page (highlight re-anchors there).
        chrome.tabs.create({ url: n.url });
        window.close();
        return;
      }
      if (act === "edit") return toggleInline(n, el);
      if (!isPage && !n.orphaned && hasContent) {
        const r = await sendTab({ type: "WLN_SCROLL_TO", id: n.id });
        if (r && r.ok) window.close();
        else toggleInline(n, el);
      } else {
        toggleInline(n, el);
      }
    });
    return el;
  }

  function toggleInline(n, el, autoAdd) {
    const existing = el.querySelector(".inline-edit");
    if (existing) { existing.remove(); return; }
    document.querySelectorAll(".inline-edit").forEach((x) => x.remove());
    const isPage = n.type === "page" || !n.quote;

    const box = document.createElement("div");
    box.className = "inline-edit";
    box.style.cssText = "grid-column:1 / -1; margin-top:8px;";
    const taStyle = "width:100%;resize:vertical;border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:13px;background:var(--surface-2);color:var(--text);outline:none;";

    let texts = commentsOf(n);
    if (!texts.length) texts = [""];

    function rowsHTML() {
      return texts.map((t, i) => `
        <div class="ie-row" data-i="${i}" style="display:flex;gap:6px;align-items:flex-start;margin-bottom:6px;">
          <textarea class="ie-text" rows="2" placeholder="${i === 0 ? "Write a note…" : "Another note…"}" style="${taStyle}">${esc(t)}</textarea>
          ${texts.length > 1 ? `<button class="mini danger ie-del" data-i="${i}" title="Remove" style="flex:none;">${ICON.trash}</button>` : ""}
        </div>`).join("");
    }
    box.innerHTML = `
      <div class="ie-rows">${rowsHTML()}</div>
      <button class="ie-add" style="font-size:12px;color:var(--primary);font-weight:600;padding:2px 0;margin-bottom:8px;">+ Add another note</button>
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div class="ie-colors" style="display:flex;gap:6px;">${isPage ? "" : Object.keys(WLN.COLORS).map((k) => `<button class="ie-sw" data-color="${k}" title="${WLN.COLORS[k].label}" style="width:20px;height:20px;border-radius:50%;background:${WLN.COLORS[k].dot};border:2px solid ${k === n.color ? "var(--text)" : "transparent"};"></button>`).join("")}</div>
        <button class="btn btn-primary btn-sm ie-save">Save</button>
      </div>`;
    box.addEventListener("click", (e) => e.stopPropagation());
    el.appendChild(box);

    const collect = () => [...box.querySelectorAll(".ie-text")].map((t) => t.value);
    const rerender = () => { box.querySelector(".ie-rows").innerHTML = rowsHTML(); wireRows(); };
    function wireRows() {
      box.querySelectorAll(".ie-del").forEach((b) => b.addEventListener("click", () => {
        texts = collect(); texts.splice(Number(b.dataset.i), 1); if (!texts.length) texts = [""]; rerender();
      }));
    }
    wireRows();
    const firstTa = box.querySelector(".ie-text");
    firstTa.focus(); firstTa.setSelectionRange(firstTa.value.length, firstTa.value.length);

    box.querySelector(".ie-add").addEventListener("click", () => {
      texts = collect(); texts.push(""); rerender();
      const tas = box.querySelectorAll(".ie-text"); tas[tas.length - 1].focus();
    });

    if (!isPage) box.querySelector(".ie-colors").addEventListener("click", async (e) => {
      const sw = e.target.closest(".ie-sw"); if (!sw) return;
      n.color = sw.dataset.color;
      await WLN.update(n.id, { color: n.color });
      box.querySelectorAll(".ie-sw").forEach((b) => b.style.borderColor = b.dataset.color === n.color ? "var(--text)" : "transparent");
      const rail = el.querySelector(".card-rail"); if (rail) rail.style.background = WLN.COLORS[n.color].dot;
    });
    const save = async () => {
      await WLN.setComments(n.id, collect());
      await reloadState();
    };
    box.querySelector(".ie-save").addEventListener("click", save);
    box.addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") save(); });
    if (autoAdd) firstTa.focus();
  }

  async function del(id, el) {
    el.style.opacity = "0.4";
    const onThisPage = notes.some((n) => n.id === id);
    // Content script can only remove notes on its own page; site notes and the
    // extension-page fallback go straight to storage.
    if (hasContent && onThisPage) await sendTab({ type: "WLN_DELETE", id });
    else await WLN.remove(id);
    notes = notes.filter((n) => n.id !== id);
    siteNotes = siteNotes.filter((n) => n.id !== id);
    render();
  }

  // Re-read notes from storage, preserving orphan flags (edits don't change anchoring).
  async function reloadState() {
    const orphanMap = new Map(notes.map((n) => [n.id, n.orphaned]));
    const all = await WLN.getAll();
    const origin = WLN.originOf(pageUrl);
    notes = all.filter((n) => WLN.urlKey(n.url) === pageKey).map((n) => ({ ...n, orphaned: orphanMap.get(n.id) || false }));
    const onIds = new Set(notes.map((n) => n.id));
    siteNotes = origin
      ? all.filter((n) => !onIds.has(n.id) && (n.origin || WLN.originOf(n.url)) === origin && WLN.urlKey(n.url) !== pageKey)
      : [];
    notes.sort((a, b) => b.updatedAt - a.updatedAt);
    siteNotes.sort((a, b) => b.updatedAt - a.updatedAt);
    render();
  }

  $("#openDash").addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "WLN_OPEN_DASHBOARD" });
    window.close();
  });
  $("#addPageNote").addEventListener("click", async () => {
    if (!pageUrl) return;
    const rec = await WLN.addPageNote(pageUrl, $("#pageTitle").textContent || "This page", "");
    await reloadState();
    const el = listEl.querySelector(`.card[data-id="${rec.id}"]`);
    if (el) toggleInline({ ...rec, orphaned: false }, el, true);
  });
  $("#shot").addEventListener("click", () => {
    // Background captures the visible tab then opens the annotator on the page.
    // Popup must close so it isn't the focused surface when the overlay appears.
    chrome.runtime.sendMessage({ type: "WLN_SCREENSHOT" });
    window.close();
  });
  $("#search").addEventListener("input", (e) => { filter = e.target.value; render(); });

  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.classList.remove("show"); setTimeout(() => (el.hidden = true), 200); }, 2400);
  }

  // Quick "Copy for AI" — this SITE's new & changed tasks (domain-versioned).
  $("#copyAi").addEventListener("click", async () => {
    const domainNotes = notes.concat(siteNotes);
    if (!domainNotes.length) return toast("No notes on this site");
    const origin = WLN.originOf(pageUrl);
    const info = await WLN.exportInfo(origin, domainNotes);
    if (!info.changed.length) return toast(`Nothing new since v${info.sinceVersion || 0}`);
    const ctx = (await WLN.getSettings()).exportContext || "";
    const md = WLNExport.toMarkdownVersioned(
      [{ host: hostOf(pageUrl) || origin, url: pageUrl, version: info.version, sinceVersion: info.sinceVersion, mode: "delta", notes: info.changed }],
      { title: "Compy — task list", context: ctx, at: Date.now(), mode: "delta" }
    );
    try { await navigator.clipboard.writeText(md); }
    catch { return toast("Clipboard blocked — open the dashboard to export"); }
    await WLN.commitExport(origin, { version: info.version, mode: "delta", snapshot: info.snapshot, text: md, count: info.changed.length });
    toast(`Copied v${info.version} · ${info.changed.length} new since v${info.sinceVersion || 0}`);
  });

  load();
})();

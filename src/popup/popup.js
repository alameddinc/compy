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
  const L = WLNI18n.t;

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
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.01"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>'
  };

  const timeAgo = WLNI18n.timeAgo;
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

    $("#pageTitle").textContent = (state && state.title) || tab?.title || L("thisPage");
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
    const err = teamError ? `<div class="team-err" role="alert">${ICON.alert}<span>${esc(teamError)}</span></div>` : "";
    $("#shotSub").textContent = L(teamProj ? "shotSubTeam" : "shotSubLocal");

    if (!teamInfo) {
      if (!formOpen && !teamError && !draft) {
        bar.innerHTML = `
          <div class="team-row">
            <div class="team-txt">
              <div class="team-main">${esc(L("teamTitle"))}</div>
              <div class="team-sub">${esc(L("teamSub"))}</div>
            </div>
            <button id="teamOpen" class="btn btn-sm team-cta" type="button">${esc(L("teamEnter"))}</button>
          </div>`;
        $("#teamOpen").addEventListener("click", () => renderTeamBar(true));
        return;
      }
      bar.innerHTML = `
        <form id="teamForm" class="team-form" novalidate>
          <div class="field" id="teamServerField" ${T.DEFAULT_SERVER ? "hidden" : ""}>
            <label for="teamServer">${esc(L("serverLabel"))}</label>
            <input id="teamServer" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://" value="${esc(T.DEFAULT_SERVER)}" />
            <small>${esc(L("serverHelp"))}</small>
          </div>
          <div class="field">
            <label for="teamKey">${esc(L("keyLabel"))}</label>
            <input id="teamKey" type="text" autocomplete="off" spellcheck="false" maxlength="24" placeholder="${esc(T.t("keyPlaceholder"))}" />
            <small>${esc(L("keyHelp"))}</small>
          </div>
          <div class="team-form-foot">
            <button class="btn btn-primary" type="submit">${esc(T.t("connect"))}</button>
            <button id="teamCancel" class="btn btn-ghost" type="button">${esc(L("cancel"))}</button>
          </div>
        </form>
        ${T.DEFAULT_SERVER ? `<button id="teamOther" class="team-link" type="button">${esc(T.t("otherServer"))}</button>` : ""}${err}`;
      const serverField = $("#teamServerField");
      // Bring back whatever was typed before the popup last closed.
      if (draft) {
        if (draft.server) { $("#teamServer").value = draft.server; serverField.hidden = false; }
        if (draft.key) $("#teamKey").value = draft.key;
      }
      const remember = () => saveDraft({ server: $("#teamServer").value.trim(), key: $("#teamKey").value.trim() });
      $("#teamServer").addEventListener("input", remember);
      $("#teamKey").addEventListener("input", remember);
      // Focus the first field that is still empty.
      ((serverField.hidden || $("#teamServer").value) ? $("#teamKey") : $("#teamServer")).focus();
      // The server address is pre-filled; only a team with its own server needs to see it.
      const other = $("#teamOther");
      if (other) other.addEventListener("click", () => { serverField.hidden = false; other.remove(); $("#teamServer").focus(); });
      $("#teamCancel").addEventListener("click", () => { teamError = ""; saveDraft(null); renderTeamBar(); });
      $("#teamForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button[type="submit"]');
        btn.disabled = true;
        btn.textContent = L("connecting");
        const r = await T.request({ type: "WLN_TEAM_CONNECT", key: $("#teamKey").value, server: $("#teamServer").value });
        if (r.ok) { teamError = ""; saveDraft(null); return loadTeam(); }
        teamError = T.errorText(r.error);
        remember();
        renderTeamBar(true); // re-renders with the draft filled back in
      });
      return;
    }

    const who = [teamInfo.takim && teamInfo.takim.ad, teamInfo.kisi && teamInfo.kisi.ad].filter(Boolean).join(" · ");
    bar.innerHTML = `
      <div class="team-row">
        <span class="team-dot ${teamProj ? "on" : ""}" aria-hidden="true"></span>
        <div class="team-txt" title="${esc(teamInfo.server || "")}">
          <div class="team-main">${esc(teamProj ? (teamProj.ad || L("tracked")) : T.t("notTeamPage"))}</div>
          <div class="team-who">${teamProj ? esc(L("tracked")) + " · " : ""}${esc(who)}</div>
          <div class="team-who team-server">${esc(hostOf(teamInfo.server || ""))}</div>
        </div>
        <button id="teamOut" class="team-link" type="button">${esc(T.t("disconnect"))}</button>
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
    const lbl = btn.querySelector("span");
    if (lbl) lbl.textContent = T.t("sending");
    const r = await T.request({ type: "WLN_TEAM_SEND", noteId: n.id });
    if (r.ok) { teamError = ""; await reloadState(); }
    else { teamError = T.errorText(r.error); btn.disabled = false; if (lbl) lbl.textContent = T.t("retry"); }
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
    if (notes.length) el.insertAdjacentHTML("beforeend", `<span class="pill">${esc(notes.length === 1 ? L("notesOne") : L("notesMany", { n: notes.length }))}</span>`);
    if (orphans) el.insertAdjacentHTML("beforeend", `<span class="pill warn" title="${esc(L("lostTitle"))}">${ICON.ghost} ${esc(L("lost", { n: orphans }))}</span>`);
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
      listEl.appendChild(divider(L("nothingHere"), ""));
    }
    if (siteShown.length) {
      listEl.appendChild(divider(L("elsewhere"), siteShown.length));
      for (const n of siteShown) listEl.appendChild(card(n, true));
    }
    if (teamShown.length) {
      listEl.appendChild(divider(T.t("fromTeam"), teamShown.length));
      for (const x of teamShown) listEl.appendChild(teamCard(x));
    }
    if (!onShown.length && !siteShown.length && !teamShown.length) {
      listEl.innerHTML = `<div class="empty"><p>${esc(L("noMatch", { q: filter }))}</p></div>`;
    }
  }

  function renderEmpty() {
    listEl.innerHTML = `
      <div class="empty">
        <h3>${esc(L("emptyTitle"))}</h3>
        <ol class="steps">
          <li><span class="num">1</span>${esc(L("step1"))}</li>
          <li><span class="num">2</span>${esc(L("step2"))}</li>
          <li><span class="num">3</span>${esc(L(teamProj ? "step3Team" : "step3Local"))}</li>
        </ol>
        <p>${esc(L("emptyOr"))}</p>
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
      ? `<div class="card-quote"><span class="tag-page">${esc(L("pageNoteTag"))}</span></div>`
      : `<div class="card-quote">${esc(n.quote)}</div>`;
    const body = comments.length
      ? comments.map((c, i) => `<div class="card-note">${i > 0 ? '<span class="cnum">' + (i + 1) + '</span>' : ""}${esc(c)}</div>`).join("")
      : `<div class="card-note empty-note">${esc(L("noNoteYet"))}</div>`;
    const where = external
      ? `<span class="card-time card-where" title="${esc(n.url)}">${ICON.ext} ${esc(n.title || hostOf(n.url))}</span>`
      : "";
    const tagRow = isPage ? "" : `<span class="card-tags"><span class="ntag" style="background:${color.hl};color:${color.ink}">${esc(color.label)}</span></span>`;
    const canSend = !external && teamProj && !(n.team && n.team.sentAt) && comments.length;
    el.innerHTML = `
      <div class="card-rail" style="background:${color.dot}"></div>
      <div class="card-body">
        ${head}
        ${body}
        <div class="card-meta">
          ${tagRow}
          ${where}
          ${n.team && n.team.sentAt ? statusPill(n.team.durum) : ""}
          ${n.orphaned ? `<span class="tag-orphan">${ICON.ghost} ${esc(L("notOnPage"))}</span>` : ""}
          ${comments.length > 1 ? `<span class="card-time">${esc(L("notesCount", { n: comments.length }))}</span>` : ""}
          <span class="card-time">${timeAgo(n.updatedAt)}</span>
        </div>
      </div>
      <div class="card-actions">
        ${external
          ? `<button class="mini" data-act="open" title="${esc(L("open"))}" aria-label="${esc(L("open"))}">${ICON.ext}</button>`
          : `<button class="mini" data-act="edit" title="${esc(L("edit"))}" aria-label="${esc(L("edit"))}">${ICON.edit}</button>`}
        <button class="mini danger" data-act="del" title="${esc(L("del"))}" aria-label="${esc(L("del"))}">${ICON.trash}</button>
      </div>
      ${canSend ? `<button class="btn btn-primary btn-sm card-send" data-act="send" type="button">${ICON.send}<span>${esc(T.t("send"))}</span></button>` : ""}`;

    el.addEventListener("click", async (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "del") return askDelete(n.id, el, e.target.closest("[data-act]"));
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

    let texts = commentsOf(n);
    if (!texts.length) texts = [""];

    function rowsHTML() {
      return texts.map((t, i) => `
        <div class="ie-row" data-i="${i}">
          <textarea class="ie-text" rows="2" placeholder="${esc(L(i === 0 ? "writeNote" : "anotherNote"))}" aria-label="${esc(L(i === 0 ? "writeNote" : "anotherNote"))}">${esc(t)}</textarea>
          ${texts.length > 1 ? `<button class="mini danger ie-del" data-i="${i}" title="${esc(L("remove"))}" aria-label="${esc(L("remove"))}">${ICON.trash}</button>` : ""}
        </div>`).join("");
    }
    box.innerHTML = `
      <div class="ie-rows">${rowsHTML()}</div>
      <button class="ie-add" type="button">${esc(L("addAnother"))}</button>
      <div class="ie-foot">
        <div class="ie-colors">${isPage ? "" : Object.keys(WLN.COLORS).map((k) => `<button class="ie-sw ${k === n.color ? "on" : ""}" data-color="${k}" title="${esc(WLN.COLORS[k].label)}" aria-label="${esc(WLN.COLORS[k].label)}" style="--sw:${WLN.COLORS[k].dot}"></button>`).join("")}</div>
        <button class="btn btn-primary btn-sm ie-save" type="button">${esc(L("save"))}</button>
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
      box.querySelectorAll(".ie-sw").forEach((b) => b.classList.toggle("on", b.dataset.color === n.color));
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

  // Two clicks to delete: the first turns the bin into "Delete?" for a moment.
  function askDelete(id, el, btn) {
    if (btn.classList.contains("confirm")) return del(id, el);
    btn.classList.add("confirm");
    btn.textContent = L("delConfirm");
    setTimeout(() => {
      if (!btn.isConnected) return;
      btn.classList.remove("confirm");
      btn.innerHTML = ICON.trash;
    }, 3000);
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
    // Same path as the keyboard shortcut: the note opens in the page editor,
    // where the one button saves it (and sends it on a team page).
    if (hasContent) {
      const r = await sendTab({ type: "WLN_ADD_PAGE_NOTE" });
      if (r && r.ok) return window.close();
    }
    const rec = await WLN.addPageNote(pageUrl, $("#pageTitle").textContent || L("thisPage"), "");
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
    if (!domainNotes.length) return toast(L("tNoNotes"));
    const origin = WLN.originOf(pageUrl);
    const info = await WLN.exportInfo(origin, domainNotes);
    if (!info.changed.length) return toast(L("tNothingNew", { v: info.sinceVersion || 0 }));
    const ctx = (await WLN.getSettings()).exportContext || "";
    const md = WLNExport.toMarkdownVersioned(
      [{ host: hostOf(pageUrl) || origin, url: pageUrl, version: info.version, sinceVersion: info.sinceVersion, mode: "delta", notes: info.changed }],
      { title: "Compy — task list", context: ctx, at: Date.now(), mode: "delta" }
    );
    try { await navigator.clipboard.writeText(md); }
    catch { return toast(L("tClipboard")); }
    await WLN.commitExport(origin, { version: info.version, mode: "delta", snapshot: info.snapshot, text: md, count: info.changed.length });
    toast(L("tCopied", { v: info.version, n: info.changed.length, s: info.sinceVersion || 0 }));
  });

  /* ---------- static labels + the shortcuts Chrome really assigned ---------- */

  function applyLabels() {
    document.documentElement.lang = WLNI18n.lang();
    document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = L(el.dataset.t); });
    $("#copyAi").title = L("copyAiTitle");
    $("#openDash").title = L("boardTitle");
    $("#search").placeholder = L("filter");
    $("#search").setAttribute("aria-label", L("filter"));
    $("#pageTitle").textContent = L("thisPage");
    $("#shotSub").textContent = L("shotSubLocal");
  }

  // Chrome silently leaves a suggested shortcut unassigned when another
  // extension already uses it, so show what is set instead of what we asked for.
  function renderShortcuts() {
    const box = $("#shortcuts");
    const want = [["highlight-selection", "scHighlight"], ["add-page-note", "scPage"], ["capture-screenshot", "scShot"], ["open-dashboard", "scBoard"]];
    const done = (cmds) => {
      const by = new Map((cmds || []).map((c) => [c.name, c.shortcut || ""]));
      const set = want.filter(([name]) => by.get(name));
      const link = `<button id="scSet" type="button">${esc(L("scSet"))}</button>`;
      box.innerHTML = set.map(([name, label]) =>
        `<span>${WLNI18n.keys(by.get(name)).map((k) => `<kbd>${esc(k)}</kbd>`).join("")}<span class="sc-lbl">${esc(L(label))}</span></span>`).join("")
        + (set.length < want.length ? `<span>${set.length ? "" : esc(L("scNone")) + " "}${link}</span>` : "");
      const b = $("#scSet");
      if (b) b.addEventListener("click", () => { chrome.tabs.create({ url: "chrome://extensions/shortcuts" }); window.close(); });
    };
    try { chrome.commands.getAll(done); } catch { done([]); }
  }

  applyLabels();
  renderShortcuts();
  load();
})();

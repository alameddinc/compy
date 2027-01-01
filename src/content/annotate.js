/* Compy — screenshot annotator (classic script, exposes global `WLNAnnotate`).
   Given a captured PNG data URL, opens a fullscreen overlay where the user can
   draw boxes / arrows / text on the shot and download (or copy) the result.
   Draws on a canvas at the image's NATURAL resolution so the exported PNG is
   crisp on retina displays; pointer coords are mapped display -> natural. */
(function (global) {
  "use strict";

  const PALETTE = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#6d28d9", "#111827", "#ffffff"];
  const Z = 2147483600;

  let host = null; // active overlay root (only one at a time)

  function el(tag, attrs, style) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (style) Object.assign(n.style, style);
    return n;
  }

  function icon(path, w) {
    return `<svg viewBox="0 0 24 24" width="${w || 16}" height="${w || 16}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  }

  function stamp() {
    const d = new Date();
    const p = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function open(dataUrl) {
    if (host) close();
    const img = new Image();
    img.onload = () => build(img);
    img.onerror = () => { img.src && console.warn("Compy: screenshot failed to load"); };
    img.src = dataUrl;
  }

  function close() {
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    sendPanel = null;
    sentNoteId = null;
    document.removeEventListener("keydown", onKey, true);
  }

  function onKey(e) {
    if (!host) return;
    const typing = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
    if (typing && e.key !== "Escape") return; // leave Ctrl+Z etc. to the text field
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
  }

  // ---- state (module-scoped, single overlay) ----
  let ctx, canvas, image, shapes, tool, color, lineW, dragging, start, hint, textInput;
  let sendPanel = null;   // team mode: note + Send row under the toolbar
  let sentNoteId = null;  // note created for this shot (reused when retrying)
  const Team = () => global.WLNTeam || null;
  const tt = (key, fallback) => (Team() ? Team().t(key) : fallback);
  const L = (key, fallback) => (global.WLNI18n ? global.WLNI18n.t(key) : fallback);
  let dlBtn = null;

  function build(img) {
    image = img;
    shapes = [];
    tool = "box";
    color = PALETTE[0];
    dragging = false;
    start = null;

    host = el("div", { "data-wln-ui": "", role: "dialog", "aria-modal": "true", "aria-label": L("dialog", "Annotate screenshot") }, {
      position: "fixed", inset: "0", zIndex: String(Z),
      background: "rgba(12,10,20,.82)", backdropFilter: "blur(2px)",
      display: "flex", flexDirection: "column", alignItems: "center",
      font: "13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"
    });

    host.appendChild(buildToolbar());
    // Team mode: on a team-project page, offer to send the (reviewed) shot.
    const T = Team();
    if (T) T.getInfo().then((info) => {
      const proje = info ? T.projectFor(info, location.href) : null;
      if (proje && host && !sendPanel) {
        sendPanel = buildSendPanel(proje);
        // One primary action per screen: with Send on offer, Download steps back.
        if (dlBtn) Object.assign(dlBtn.style, { background: "#fff", color: "#16181d", border: "1px solid #e5e7eb" });
        host.insertBefore(sendPanel, host.children[1] || null);
      }
    });

    const stage = el("div", null, {
      flex: "1", width: "100%", display: "grid", placeItems: "center",
      overflow: "hidden", padding: "12px 16px 20px", minHeight: "0"
    });

    canvas = el("canvas", null, {
      maxWidth: "100%", maxHeight: "100%", cursor: "crosshair",
      borderRadius: "10px", boxShadow: "0 24px 70px rgba(0,0,0,.5)",
      background: "#fff", touchAction: "none"
    });
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    ctx = canvas.getContext("2d");
    lineW = Math.max(3, Math.round(img.naturalWidth / 480));

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointerleave", onUp);

    stage.appendChild(canvas);
    host.appendChild(stage);
    (document.body || document.documentElement).appendChild(host);
    document.addEventListener("keydown", onKey, true);
    redraw();
  }

  function buildToolbar() {
    const bar = el("div", { "data-wln-ui": "" }, {
      display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap",
      justifyContent: "center", margin: "14px 0 2px", padding: "8px 10px",
      background: "#fff", color: "#16181d", borderRadius: "14px",
      boxShadow: "0 12px 34px rgba(0,0,0,.4)"
    });

    const tools = [
      ["box", L("box", "Box"), icon('<rect x="4" y="5" width="16" height="14" rx="2"/>')],
      ["arrow", L("arrow", "Arrow"), icon('<path d="M5 19 19 5"/><path d="M11 5h8v8"/>')],
      ["text", L("text", "Text"), icon('<path d="M5 6h14M12 6v13M9 19h6"/>')],
      // Solid black box: hides passwords, tokens, personal data before sharing.
      ["redact", tt("redact", "Redact"), icon('<rect x="3" y="8" width="18" height="8" rx="1.5" fill="currentColor"/>')]
    ];
    const toolBtns = {};
    for (const [key, label, svg] of tools) {
      const b = mkBtn(svg + `<span style="margin-left:5px">${label}</span>`, () => setTool(key, toolBtns));
      Object.assign(b.style, { padding: "7px 11px" });
      toolBtns[key] = b;
      bar.appendChild(b);
    }
    setTool("box", toolBtns);

    bar.appendChild(sep());

    for (const c of PALETTE) {
      const sw = el("button", { type: "button", "aria-label": L("color", "Colour") + " " + c }, {
        width: "24px", height: "24px", borderRadius: "50%", cursor: "pointer",
        background: c, border: c === "#ffffff" ? "1px solid #d1d5db" : "1px solid rgba(0,0,0,.12)",
        outline: "2px solid transparent", padding: "0"
      });
      sw.addEventListener("click", () => {
        color = c;
        [...bar.querySelectorAll("[data-sw]")].forEach((x) => (x.style.outlineColor = "transparent"));
        sw.style.outlineColor = "#6d28d9";
      });
      sw.setAttribute("data-sw", "");
      if (c === color) sw.style.outlineColor = "#6d28d9";
      bar.appendChild(sw);
    }

    bar.appendChild(sep());
    bar.appendChild(mkBtn(icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-1"/>') + '<span style="margin-left:5px">' + L("undo", "Undo") + '</span>', undo));
    const dl = mkBtn(icon('<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/>') + '<span style="margin-left:5px">' + L("download", "Download") + '</span>', download);
    dlBtn = dl;
    Object.assign(dl.style, { background: "#6d28d9", color: "#fff", border: "1px solid #6d28d9" });
    bar.appendChild(dl);
    bar.appendChild(mkBtn(icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>') + '<span style="margin-left:5px">' + L("copy", "Copy") + '</span>', copy));
    bar.appendChild(mkBtn(icon('<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>') + '<span style="margin-left:5px">' + L("saveShot", "Save") + '</span>', save));
    bar.appendChild(sep());
    const x = mkBtn(icon('<path d="M6 6l12 12M18 6 6 18"/>'), close);
    x.setAttribute("aria-label", L("close", "Close"));
    x.title = L("close", "Close") + " (Esc)";
    bar.appendChild(x);

    hint = el("span", { role: "status" }, { flexBasis: "100%", textAlign: "center", color: "#5b6172", fontSize: "12px", fontWeight: "600" });
    bar.appendChild(hint);
    return bar;
  }

  function mkBtn(html, onClick) {
    const b = el("button", { type: "button" }, {
      display: "inline-flex", alignItems: "center", cursor: "pointer",
      padding: "7px 10px", border: "1px solid #e5e7eb", borderRadius: "9px",
      background: "#fff", color: "#16181d", font: "600 13px/1 inherit", whiteSpace: "nowrap"
    });
    b.innerHTML = html;
    b.addEventListener("click", onClick);
    return b;
  }

  function sep() {
    return el("span", null, { width: "1px", height: "22px", background: "#e5e7eb", margin: "0 2px" });
  }

  function setTool(t, btns) {
    tool = t;
    for (const k in btns) {
      const on = k === t;
      btns[k].style.background = on ? "#f3eefe" : "#fff";
      btns[k].style.borderColor = on ? "#c4b5fd" : "#e5e7eb";
      btns[k].style.color = on ? "#6d28d9" : "#16181d";
    }
    if (hint) hint.textContent = t === "text" ? L("hintText", "Click to place text") : t === "redact" ? tt("redactHint", "Drag over anything private") : L("hintDraw", "Drag to draw");
    if (canvas) canvas.style.cursor = t === "text" ? "text" : "crosshair";
  }

  // pointer (client) -> canvas natural coords
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top) * (canvas.height / r.height)
    };
  }

  function onDown(e) {
    if (textInput) return; // finish current text first
    e.preventDefault();
    const p = toCanvas(e);
    if (tool === "text") return placeText(p, e);
    dragging = true;
    start = p;
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
  }

  function onMove(e) {
    if (!dragging) return;
    const p = toCanvas(e);
    redraw({ tool, color, x1: start.x, y1: start.y, x2: p.x, y2: p.y });
  }

  function onUp(e) {
    if (!dragging) return;
    dragging = false;
    const p = toCanvas(e);
    const dx = Math.abs(p.x - start.x), dy = Math.abs(p.y - start.y);
    if (dx > 4 || dy > 4) shapes.push({ tool, color, x1: start.x, y1: start.y, x2: p.x, y2: p.y });
    start = null;
    redraw();
  }

  function placeText(p, e) {
    const r = canvas.getBoundingClientRect();
    const fontPx = Math.round(lineW * 7);
    textInput = el("input", { type: "text", placeholder: "Type…" }, {
      position: "fixed", left: e.clientX + "px", top: (e.clientY - fontPx * 0.5 * (r.height / canvas.height)) + "px",
      zIndex: String(Z + 1), font: `700 ${Math.max(14, fontPx * (r.height / canvas.height))}px -apple-system,sans-serif`,
      color, background: "rgba(255,255,255,.9)", border: "1px dashed #6d28d9",
      borderRadius: "4px", padding: "2px 6px", minWidth: "120px", outline: "none"
    });
    const commit = () => {
      if (!textInput) return; // guard re-entrancy: removeChild below fires blur -> commit again
      const node = textInput;
      textInput = null;
      const v = node.value.trim();
      if (v) shapes.push({ tool: "text", color, x1: p.x, y1: p.y, text: v, font: fontPx });
      if (node.parentNode) node.parentNode.removeChild(node);
      redraw();
    };
    textInput.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") commit();
      else if (ev.key === "Escape") { textInput.value = ""; commit(); }
    });
    textInput.addEventListener("blur", commit);
    host.appendChild(textInput);
    textInput.focus();
  }

  function undo() {
    shapes.pop();
    redraw();
  }

  function drawShape(s) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = lineW;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (s.tool === "redact") {
      ctx.fillStyle = "#000000";
      ctx.fillRect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
    } else if (s.tool === "box") {
      ctx.strokeRect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
    } else if (s.tool === "arrow") {
      const head = lineW * 5;
      const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s.x2, s.y2);
      ctx.lineTo(s.x2 - head * Math.cos(ang - Math.PI / 6), s.y2 - head * Math.sin(ang - Math.PI / 6));
      ctx.lineTo(s.x2 - head * Math.cos(ang + Math.PI / 6), s.y2 - head * Math.sin(ang + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    } else if (s.tool === "text") {
      const fp = s.font || Math.round(lineW * 7);
      ctx.font = `700 ${fp}px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif`;
      ctx.textBaseline = "middle";
      // subtle outline for legibility on any background
      ctx.lineWidth = Math.max(2, fp / 8);
      ctx.strokeStyle = s.color === "#ffffff" ? "rgba(0,0,0,.55)" : "rgba(255,255,255,.85)";
      ctx.strokeText(s.text, s.x1, s.y1);
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, s.x1, s.y1);
    }
  }

  function redraw(preview) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const s of shapes) drawShape(s);
    if (preview) drawShape(preview);
  }

  function toBlob() {
    return new Promise((res) => canvas.toBlob(res, "image/png"));
  }

  async function download() {
    const blob = await toBlob();
    const a = el("a", { download: `compy-${stamp()}.png` });
    a.href = URL.createObjectURL(blob);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    flash(L("downloaded", "Downloaded") + " ✓");
  }

  async function copy() {
    try {
      const blob = await toBlob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      flash(L("copied", "Copied") + " ✓");
    } catch (e) {
      flash(L("failed", "Copy blocked"));
    }
  }

  // Persist the annotated shot into Compy's local gallery (dashboard → Screenshots).
  // Not part of AI exports — a private archive on the device.
  async function save() {
    const W = window.WLN;
    if (!W || !W.addShot) return flash(L("failed", "Save unavailable"));
    try {
      await W.addShot({ dataUrl: canvas.toDataURL("image/png"), url: location.href, title: document.title, w: canvas.width, h: canvas.height });
      close(); // saved to the gallery — dismiss the editor (Copy/Download leave it open)
    } catch (e) {
      flash(L("failed", "Save failed"));
    }
  }

  /* ---------- team mode: send the shot the user is looking at ---------- */

  const MAX_UPLOAD_BYTES = 4.5 * 1024 * 1024; // server accepts PNG up to 5 MB

  function dataUrlBytes(dataUrl) {
    return Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75);
  }

  // PNG of exactly what is on the canvas (annotations and redactions baked in).
  // Scaled down, at most a few times, if it would exceed the upload limit.
  function exportForUpload() {
    let out = canvas.toDataURL("image/png");
    let scale = 1;
    for (let i = 0; i < 4 && dataUrlBytes(out) > MAX_UPLOAD_BYTES; i++) {
      scale *= 0.75;
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(canvas.width * scale));
      c.height = Math.max(1, Math.round(canvas.height * scale));
      c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
      out = c.toDataURL("image/png");
    }
    return out;
  }

  function buildSendPanel(proje) {
    const T = Team();
    const row = el("div", { "data-wln-ui": "" }, {
      display: "flex", flexDirection: "column", gap: "8px", margin: "8px 0 0", padding: "12px 14px",
      background: "#fff", color: "#16181d", borderRadius: "14px", width: "min(760px, calc(100% - 32px))",
      boxSizing: "border-box", boxShadow: "0 12px 34px rgba(0,0,0,.4)"
    });
    const label = el("div", null, { fontWeight: "700", fontSize: "13px", color: "#6d28d9", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
    label.textContent = `${T.t("send")}: ${proje.ad || T.t("teamKey")}`;
    const input = el("textarea", { rows: "3", maxlength: "5000", placeholder: T.t("shotNote") }, {
      width: "100%", boxSizing: "border-box", minHeight: "72px", maxHeight: "180px", padding: "9px 11px",
      border: "1px solid #d1d5db", borderRadius: "10px", fontFamily: "inherit", fontSize: "15px", lineHeight: "1.45",
      color: "#111827", background: "#fff", outline: "none", resize: "none"
    });
    const foot = el("div", null, { display: "flex", alignItems: "center", gap: "10px" });
    const msg = el("span", null, { flex: "1", minWidth: "0", fontSize: "12px", lineHeight: "1.35", color: "#6b7280" });
    const say = (text, error) => {
      msg.textContent = text || T.t("shotHint");
      msg.style.color = text && error !== false ? "#dc2626" : "#6b7280";
      msg.style.fontWeight = text && error !== false ? "600" : "400";
    };
    say("");
    const btn = mkBtn(T.t("send"), doSend);
    Object.assign(btn.style, { background: "#6d28d9", color: "#fff", border: "1px solid #6d28d9", padding: "10px 22px", fontSize: "14px", fontWeight: "700" });

    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight + 2, 180) + "px";
      say("");
    });
    input.addEventListener("focus", () => { input.style.borderColor = "#6d28d9"; });
    input.addEventListener("blur", () => { input.style.borderColor = "#d1d5db"; });
    // Keep the page's own shortcuts (and the overlay's Esc / Ctrl+Z) away while typing.
    // Enter sends, Shift+Enter starts a new line.
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); doSend(); }
    });
    setTimeout(() => { try { input.focus(); } catch (e) {} }, 0);

    async function doSend() {
      const W = global.WLN;
      const text = input.value.trim();
      if (!text) { say(T.t("noteRequired")); input.focus(); return; }
      if (!W || btn.disabled) return;
      btn.disabled = true;
      btn.textContent = T.t("sending");
      say("");
      try {
        // The shot travels with a page note; keep the note id so a retry
        // re-sends the same request instead of creating a second one.
        if (!sentNoteId) {
          sentNoteId = (await W.add({
            type: "page", url: location.href, title: document.title, comments: [W.mkComment(text)],
            viewport: { w: window.innerWidth, h: window.innerHeight }
          })).id;
        }
        else await W.setPrimaryComment(sentNoteId, text);
        const r = await T.request({ type: "WLN_TEAM_SEND", noteId: sentNoteId, shot: exportForUpload() });
        if (r.ok) {
          btn.textContent = T.t("sent");
          setTimeout(close, 700);
          return;
        }
        say(T.errorText(r.error));
      } catch (e) {
        say(T.errorText("unknown"));
      }
      btn.disabled = false;
      btn.textContent = T.t("retry");
    }

    foot.appendChild(msg);
    foot.appendChild(btn);
    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(foot);
    return row;
  }

  function flash(text) {
    if (!hint) return;
    const prev = hint.textContent;
    hint.textContent = text;
    hint.style.color = "#16a34a";
    setTimeout(() => { if (hint) { hint.textContent = prev; hint.style.color = "#5b6172"; } }, 1600);
  }

  global.WLNAnnotate = { open, close };
})(typeof window !== "undefined" ? window : globalThis);

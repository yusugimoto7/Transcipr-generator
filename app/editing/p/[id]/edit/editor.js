// The hand editor of Video Editing (Hamed, 29 Oct 2026: "like CapCut", benchmarked on his screen
// recording of CapCut: split, speed, dragging clips, overlays; phone and desktop). It edits a version
// under review the way CapCut does, over the version's 720p preview, and hands back a cut list in that
// version's own seconds: the pieces to keep, in order, each with its speed, and picture overlays. The
// worker in english-sugimotovisa (scripts/hand_edit.py) maps the list back to the original footage and
// renders the full-quality file from it, so nothing made here is ever a re-encode of the preview.
//
//
// On the whole original (Hamed, 4 Nov 2026: "like CapCut or Premiere, a cut timeline whose clips I can
// stretch back"): with opts.basis "source" the editor plays the worker's light copy of the original
// footage and starts from the automatic cut's own clips (opts.initial, in the original's seconds), so a
// clip's edge can be dragged into what the cut removed; the cut list then goes back in the original's
// seconds and is rendered from it as it is.
//
// Written as plain DOM code mounted by page.jsx: dragging a clip redraws positions on every pointer
// move, and React re-renders in that path made dragging stutter on a phone in the prototype.

const FPS = 30, MIN = 0.1, OVMIN = 0.3, TW = 34, SNAP = 8;
const ANCH = [0.1, 1, 2, 5, 10, 100]; // CapCut's speed scale: equal spacing between these
const MAX_OVERLAYS = 10, OV_PX = 1600;

const ICON = {
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  edit: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  split: '<path d="M9 3v18M15 3v18"/><path d="M4 8h3M4 16h3M17 8h3M17 16h3"/>',
  speed: '<path d="M12 20a8 8 0 1 1 8-8"/><path d="m12 12 4-4"/><circle cx="12" cy="12" r="1.2"/>',
  overlay: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="11" y="11" width="7" height="6" rx="1"/>',
  add: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 8.5v7M8.5 12h7"/>',
  del: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  tin: '<path d="M5 4v16"/><path d="m13 8-4 4 4 4"/><path d="M9 12h11"/>',
  tout: '<path d="M19 4v16"/><path d="m11 8 4 4-4 4"/><path d="M15 12H4"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  back2: '<path d="m12 6-6 6 6 6M18 6l-6 6 6 6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  zin: '<circle cx="11" cy="11" r="6.5"/><path d="M20.5 20.5 16 16M11 8v6M8 11h6"/>',
  zout: '<circle cx="11" cy="11" r="6.5"/><path d="M20.5 20.5 16 16M8 11h6"/>',
  zfit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  prevf: '<path d="M15 6 9 12l6 6"/><path d="M6 6v12"/>',
  nextf: '<path d="m9 6 6 6-6 6"/><path d="M18 6v12"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-2"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h2"/>',
};
const svg = (k, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
const SCALE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>';
const esc = (x) => String(x).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);

// Saved as you go (Hamed, 5 Nov 2026: "like CapCut: every edit is saved; I leave, do something else,
// come back and carry on, and export only when the edit is done"): every change is sent to the server a
// moment later (opts.onDraft, pictures once each through opts.onDraftImage), opts.draft reopens it, and
// "Make version" is the export. Leaving asks nothing unless a save failed.
//
// opts: { src, strip, draft, onDraft(edit) -> Promise, onDraftImage(key, dataUrl) -> Promise<path>, draftImage(key) -> url, (the filmstrip's address, lib/editing/filmstrip.js), title, version, t(fa, en), rtl, onSave({ pieces, overlays, basis }) -> Promise, onClose(),
//         basis: "source" | undefined, initial: [{ in, out, speed }] in the media's seconds }
export function mountEditor(host, opts) {
  const t = opts.t;
  const ORIGINAL = opts.basis === "source";
  host.innerHTML = `<div class="he"><div id="he-app">
  <header>
    <button class="icon" id="he-close" aria-label="${t("بستن ویرایشگر", "Close the editor")}">${svg("close", 2)}</button>
    <span class="title" id="he-title">${esc(opts.title || "")}</span>
    <span class="spacer"></span>
    <span class="save" id="he-save" role="status" aria-live="polite"></span>
    ${(opts.subtitles || []).length ? `<button class="pill ghost" id="he-subs">${t("زیرنویس", "Subtitles")}</button>` : ""}
    <button class="pill ghost" id="he-list">${t("لیست برش", "Cut list")}</button>
    <button class="pill primary" id="he-done">${t("ساخت نسخه", "Make version")}</button>
  </header>
  <div id="he-stage">
    <video id="he-v" playsinline webkit-playsinline preload="auto"></video>
    <div id="he-frame"><i class="guide" id="he-gv"></i><i class="guide" id="he-gh"></i></div>
    <div id="he-empty">${t("در حال باز کردن پیش‌نمایش…", "Opening the preview…")}</div>
    <button type="button" id="he-sub" hidden aria-label="${t("ویرایش این جملهٔ زیرنویس", "Edit this subtitle line")}"></button>
  </div>
  <div id="he-transport">
    <div class="tc" id="he-tc">00:00 <span>/ 00:00</span></div>
    <button class="icon" id="he-prevf" aria-label="${t("یک فریم عقب", "Back one frame")}">${svg("prevf", 2)}</button>
    <button class="icon play" id="he-play" aria-label="${t("پخش", "Play")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path id="he-playPath" d="M7 4.5v15l13-7.5z"/></svg></button>
    <button class="icon" id="he-nextf" aria-label="${t("یک فریم جلو", "Forward one frame")}">${svg("nextf", 2)}</button>
    <span class="spacer"></span>
    <button class="icon" id="he-zout" aria-label="${t("کوچک کردن خط زمان", "Zoom out the timeline")}" title="${t("کوچک کردن خط زمان (−)", "Zoom out (−)")}">${svg("zout", 2)}</button>
    <button class="icon" id="he-zfit" aria-label="${t("کل ویدیو در یک نگاه", "Fit the whole video")}" title="${t("کل ویدیو در یک نگاه", "Fit the whole video")}">${svg("zfit", 2)}</button>
    <button class="icon" id="he-zin" aria-label="${t("بزرگ کردن خط زمان", "Zoom in the timeline")}" title="${t("بزرگ کردن خط زمان (+)", "Zoom in (+)")}">${svg("zin", 2)}</button>
    <button class="icon" id="he-undo" aria-label="${t("برگرداندن", "Undo")}" disabled>${svg("undo", 2)}</button>
    <button class="icon" id="he-redo" aria-label="${t("دوباره", "Redo")}" disabled>${svg("redo", 2)}</button>
  </div>
  <div id="he-tl">
    <div id="he-scroller"><div id="he-content"><div id="he-ruler"></div><div id="he-lane"></div><div id="he-olane"></div></div></div>
    <button id="he-addRow">${svg("plus", 2)}${t("افزودن تصویر روی ویدیو", "Add overlay")}</button>
    <div id="he-reorder" hidden></div>
    <div id="he-playhead"></div>
  </div>
  <nav id="he-tools"></nav>
  <aside id="he-panel" dir="${opts.rtl ? "rtl" : "ltr"}" aria-label="${t("جزئیات", "Inspector")}"></aside>
</div>
<input type="file" id="he-ofile" accept="image/*" hidden>
<div id="he-toast" role="status" dir="auto"></div>
<div id="he-sheet" dir="${opts.rtl ? "rtl" : "ltr"}" hidden></div></div>`;

  const $ = (id) => host.querySelector("#he-" + id);
  const v = $("v"), app = $("app"), sc = $("scroller"), content = $("content"), lane = $("lane"), olane = $("olane"),
    ruler = $("ruler"), tlEl = $("tl"), frame = $("frame"), panel = $("panel"), rl = $("reorder"), stage = $("stage");
  const desk = matchMedia("(min-width:900px) and (min-height:560px)");
  const geo = () => (desk.matches ? { top: 32, th: 68, row: 42, oh: 34 } : { top: 30, th: 58, row: 38, oh: 30 });

  // every listener on window, document or the media query goes through on(), so unmounting removes them
  const offs = [];
  const on = (target, type, fn, o) => { target.addEventListener(type, fn, o); offs.push(() => target.removeEventListener(type, fn, o)); };

  let dur = 0, segs = [], ovs = [], imgs = {}, sel = null, bar = "root", panelOpen = null, saving = false, dead = false;
  let pps = 50, playing = false, pad = 0, lastSet = -1, nextId = 1;
  let strip = null, past = [], future = [], thumbs = [], thumbStep = 1, gesture = null, quietClick = 0, frameW = 1, frameH = 1;
  let tnow = 0; // the playhead, in seconds of the edited timeline

  /* ---------- model: kept pieces of the version, in timeline order; overlays on their own track ---------- */
  const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
  const len = (s) => (s.out - s.in) / s.speed;
  const total = () => segs.reduce((a, s) => a + len(s), 0);
  const startOf = (i) => { let a = 0; for (let k = 0; k < i; k++) a += len(segs[k]); return a; };
  const segIdx = (id) => segs.findIndex((s) => s.id === id);
  const selSeg = () => (sel && sel.k === "seg" ? segs.find((s) => s.id === sel.id) : null);
  const selOv = () => (sel && sel.k === "ov" ? ovs.find((o) => o.id === sel.id) : null);
  function locate(time) {
    let a = 0;
    for (let i = 0; i < segs.length; i++) {
      const L = len(segs[i]);
      if (time < a + L - 1e-6 || i === segs.length - 1) return { i, s: segs[i], src: segs[i].in + clamp(time - a, 0, L) * segs[i].speed };
      a += L;
    }
    return null;
  }
  /* ---------- subtitles (Hamed, 23 Dec 2026: «هم ویدیو ادیت شده رو بتونم ادیت کنم، هم ساب تایتلی که زده شده رو
     ببینم و ادیت کنم، همزمان»): the version's lines, placed on the footage (a, b in the editor's own seconds), shown
     over the picture as it plays, and typed over here; the next version writes them exactly as typed ---------- */
  const subLines = opts.subtitles || [];
  let subEdits = {}; // line number -> the text typed
  const subText = (l) => (subEdits[l.n] !== undefined ? subEdits[l.n] : l.text);
  function subAt() {
    const L = locate(tnow); if (!L) return null;
    return subLines.find((l) => L.src >= l.a && L.src < l.b) || null;
  }
  function showSub() {
    // on the version's own preview the subtitles are already in the picture: the list alone edits them there
    const el = $("sub"); if (!el || !subLines.length || !ORIGINAL) return;
    const l = subAt();
    if (!l) { el.hidden = true; return; }
    el.hidden = false; el.dataset.n = l.n; el.textContent = subText(l);
    el.classList.toggle("edited", subEdits[l.n] !== undefined);
    el.dir = opts.subDir || "auto";
  }
  function setSub(n, text) {
    const l = subLines.find((x) => x.n === n); if (!l) return;
    const clean = String(text || "").replace(/[\r\n]+/g, " ").replace(/[ \t]+/g, " ").trim();
    if (!clean || clean === l.text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()) delete subEdits[n]; else subEdits[n] = clean;
    showSub(); queueSave();
  }
  function editSub(n) {
    pause();
    const l = subLines.find((x) => x.n === n); if (!l) return;
    const sh = $("sheet");
    sh.innerHTML = `<div class="card" role="dialog" aria-label="${t("ویرایش زیرنویس", "Edit a subtitle line")}"><h2>${t(`جملهٔ ${n}`, `Line ${n}`)}</h2>`
      + `<textarea id="he-subText" rows="3" dir="${opts.subDir || "auto"}" style="width:100%;font:inherit;font-size:17px;padding:10px;border-radius:10px">${esc(subText(l))}</textarea>`
      + (subEdits[n] !== undefined ? `<p>${t("قبلاً: ", "Was: ")}<bdi>${esc(l.text)}</bdi></p>` : "")
      + `<div class="row"><button class="pill ghost" id="he-subCancel">${t("انصراف", "Cancel")}</button>`
      + (subEdits[n] !== undefined ? `<button class="pill ghost" id="he-subUndo">${t("برگردوندن متن اصلی", "Back to the original")}</button>` : "")
      + `<button class="pill primary" id="he-subOk">${t("ذخیره", "Save")}</button></div></div>`;
    sh.hidden = false;
    const ta = $("subText"); ta.focus();
    $("subCancel").onclick = () => { sh.hidden = true; };
    const u = $("subUndo"); if (u) u.onclick = () => { setSub(n, l.text); sh.hidden = true; };
    $("subOk").onclick = () => { setSub(n, ta.value); sh.hidden = true; };
    sh.onclick = (e) => { if (e.target === sh) sh.hidden = true; };
  }
  function showSubs() {
    pause();
    const sh = $("sheet");
    const kept = (l) => segs.some((s) => l.b > s.in && l.a < s.out);
    sh.innerHTML = `<div class="card" role="dialog" aria-label="${t("زیرنویس", "Subtitles")}"><h2>${t("زیرنویس", "Subtitles")}</h2>`
      + `<p>${t("هر جمله رو همین‌جا درست کن؛ نسخهٔ بعد دقیقاً همون‌طور که نوشتی میاد. جمله‌ای که تکه‌اش رو حذف کردی خاکستریه و توی نسخهٔ بعد نیست. روی خود زیرنویس روی ویدیو هم می‌شه زد.", "Fix any line right here; the next version shows it exactly as typed. A line whose piece you removed is grey and is not in the next version. You can also tap the subtitle on the video.")}</p>`
      + `<ol class="he-subList">${subLines.map((l) => `<li class="${kept(l) ? "" : "gone"}${subEdits[l.n] !== undefined ? " edited" : ""}"><span class="t">${mmss(Math.max(0, l.a))}</span>`
        + `<textarea data-n="${l.n}" rows="2" dir="${opts.subDir || "auto"}">${esc(subText(l))}</textarea></li>`).join("")}</ol>`
      + `<div class="row"><button class="pill ghost" id="he-subsClose">${t("بستن", "Close")}</button><button class="pill primary" id="he-subsOk">${t("ذخیره", "Save")}</button></div></div>`;
    sh.hidden = false;
    $("subsClose").onclick = () => { sh.hidden = true; };
    $("subsOk").onclick = () => { sh.querySelectorAll("textarea[data-n]").forEach((ta) => setSub(+ta.dataset.n, ta.value)); sh.hidden = true; };
    sh.onclick = (e) => { if (e.target === sh) sh.hidden = true; };
  }
  if (subLines.length) {
    $("sub").onclick = (e) => { e.stopPropagation(); editSub(+$("sub").dataset.n); };
    $("subs").onclick = () => showSubs();
  }

  // pictures stay out of the history (imgs): a snapshot per edit would copy every picture each time
  const snap = () => JSON.stringify({ segs, ovs });
  function commit(before) { if (before === snap()) return; past.push(before); if (past.length > 150) past.shift(); future = []; refreshUndo(); queueSave(); }
  function refreshUndo() { $("undo").disabled = !past.length; $("redo").disabled = !future.length; }
  function restore(j) {
    const o = JSON.parse(j); segs = o.segs; ovs = o.ovs;
    if (sel && !(sel.k === "seg" ? segs : ovs).some((x) => x.id === sel.id)) sel = null;
    tnow = Math.min(tnow, total()); refreshUndo(); render(); seekVideo();
  }
  function undo() { if (!past.length || gesture) return; future.push(snap()); restore(past.pop()); queueSave(); }
  function redo() { if (!future.length || gesture) return; past.push(snap()); restore(future.pop()); queueSave(); }

  /* ---------- saved as you go ---------- */
  let baseSnap = null, baseSegs = [], saveTimer = 0, saveState = "idle", saveAgain = false, savedPaths = {};
  const SAVE_WORDS = { saving: ["در حال ذخیره…", "Saving…"], saved: ["ذخیره شد", "Saved"], error: ["ذخیره نشد؛ دوباره امتحان می‌شه", "Not saved; trying again"] };
  function showSave(st) { saveState = st; const el = $("save"); el.textContent = SAVE_WORDS[st] ? t(...SAVE_WORDS[st]) : ""; el.dataset.st = st; }
  function queueSave(delay = 1200) {
    if (!opts.onDraft || !dur) return;
    clearTimeout(saveTimer); saveTimer = setTimeout(doSave, delay);
    if (saveState !== "saving") showSave("saving");
  }
  async function doSave() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (dead || !opts.onDraft) return;
    if (saveState === "saving" && doSave.busy) { saveAgain = true; return; }
    doSave.busy = true; showSave("saving");
    try {
      // each picture over the video goes up once; the edit names it by its key
      for (const o of ovs) if (!savedPaths[o.img] && imgs[o.img]) savedPaths[o.img] = await opts.onDraftImage(o.img, imgs[o.img]);
      const images = {}; for (const o of ovs) if (savedPaths[o.img]) images[o.img] = savedPaths[o.img];
      await opts.onDraft({ basis: ORIGINAL ? "source" : "version", segs, ovs, images, subs: subEdits });
      showSave(saveAgain ? "saving" : "saved");
    } catch (e) {
      showSave("error"); saveTimer = setTimeout(doSave, 8000);
    } finally {
      doSave.busy = false;
      if (saveAgain) { saveAgain = false; doSave(); }
    }
  }
  const unsaved = () => !!saveTimer || doSave.busy || saveState === "error";
  on(document, "visibilitychange", () => { if (document.visibilityState === "hidden" && saveTimer) doSave(); });
  async function toDataUrl(url) {
    const b = await (await fetch(url, { credentials: "same-origin" })).blob();
    return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(b); });
  }
  // the edit saved last time, over the automatic cut it started from
  async function openDraft(d) {
    if (d.subs && typeof d.subs === "object") for (const [k, x] of Object.entries(d.subs)) if (subLines.some((l) => l.n === +k)) subEdits[+k] = String(x);
    const keep = (d.segs || []).map((x) => ({ id: nextId++, in: clamp(+x.in, 0, dur), out: clamp(+x.out, 0, dur), speed: clamp(+x.speed || 1, 0.1, 100), ...voiceOf(x) })).filter((x) => x.out - x.in >= MIN / 2);
    if (!keep.length) return;
    segs = keep;
    const pics = [];
    for (const o of d.ovs || []) {
      if (!d.images || !d.images[o.img]) continue;
      try { imgs[o.img] = await toDataUrl(opts.draftImage(o.img)); savedPaths[o.img] = d.images[o.img]; pics.push({ ...o, id: nextId++ }); } catch (e) {}
    }
    ovs = pics;
    tnow = 0; render(); seekVideo(); showSave("saved");
    toast(t("ویرایش ذخیره‌شده‌ت باز شد", "Your saved edit is open"));
  }
  $("undo").onclick = undo; $("redo").onclick = redo;

  /* ---------- formatting ---------- */
  const mmss = (x) => { x = Math.max(0, x); const m = Math.floor(x / 60), s = Math.floor(x % 60); return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0"); };
  const exact = (x) => { const m = Math.floor(x / 60), s = x - m * 60; return m + ":" + s.toFixed(3).padStart(6, "0"); };
  // two decimals under 10x, so 1.01x reads as itself (Hamed, 28 Dec 2026: «i need to apply 1.01 means 0.01 jumps»)
  // A clip's voice, one shape for the clip, the draft and the cut list (`voiceOf` in lib/editing/projects.js is the same).
  // Drafts and versions made before the presets stored only `shift` (semitones with cents as hundredths, on).
  const pick3 = (v, list, d) => (list.includes(v) ? v : d);
  function voiceOf(x) {
    const old = x.semi === undefined && x.cent === undefined, sh = +x.shift || 0;
    const semi = clamp(Math.round(old ? sh : +x.semi || 0), -12, 12), cent = clamp(Math.round(old ? (sh - Math.round(sh)) * 100 : +x.cent || 0), -100, 100);
    const ps = x.ps === undefined ? true : !!x.ps, auto = x.auto === undefined ? true : !!x.auto;
    const win = auto ? "standard" : pick3(x.win || x.window, ["short", "standard", "long"], "standard");
    const trans = auto ? "crisp" : pick3(x.trans || x.transients, ["crisp", "mixed", "smooth"], "crisp");
    return { pitch: !!x.pitch, ps, semi, cent, shift: ps ? Math.round((semi + cent / 100) * 100) / 100 : 0, formant: x.formant !== false,
      prec: pick3(x.prec, ["low", "medium", "high"], "high"), auto, win, trans, window: win, transients: trans };
  }
  const shiftOf = (s) => voiceOf(s).shift;
  const fmtX = (x) => (x < 10 ? String(+x.toFixed(2)) : Math.round(x)) + "x";
  let toastT;
  function toast(msg) { const el = $("toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), 2200); }
  const buzz = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };

  /* ---------- layout and drawing ---------- */
  function ovRows() {
    // overlays that overlap in time go on separate rows, as CapCut stacks them
    const ends = [], map = {};
    [...ovs].sort((a, b) => a.start - b.start).forEach((o) => { let r = 0; while (ends[r] !== undefined && ends[r] > o.start + 1e-6) r++; ends[r] = o.start + o.len; map[o.id] = r; });
    return { map, n: ends.length };
  }
  function layout() {
    const g = geo(), rows = ovRows();
    pad = sc.clientWidth / 2;
    const T = total(), W = Math.max(T, ...ovs.map((o) => o.start + o.len)) * pps;
    content.style.width = W + pad * 2 + "px";
    for (const el of [lane, ruler, olane]) el.style.left = pad + "px";
    lane.style.width = T * pps + "px"; ruler.style.width = olane.style.width = W + "px";
    lane.style.top = rl.style.top = g.top + "px"; lane.style.height = rl.style.height = g.th + "px";
    const otop = g.top + g.th + 10;
    olane.style.top = otop + "px";
    const addTop = otop + rows.n * g.row;
    $("addRow").style.top = addTop + "px";
    const compact = panelOpen && !desk.matches; // phone with a panel open: only the main track, as in CapCut
    $("addRow").hidden = compact;
    const h = compact ? g.top + g.th + 12 : Math.max(desk.matches ? 232 : 184, addTop + 30 + 12);
    if (app.style.getPropertyValue("--tlh") !== h + "px") app.style.setProperty("--tlh", h + "px");
    return rows;
  }
  function renderRuler() {
    const W = parseFloat(ruler.style.width) / pps, step = pps >= 70 ? 1 : pps >= 30 ? 2 : pps >= 12 ? 5 : pps >= 5 ? 10 : pps >= 2 ? 30 : pps >= 1 ? 60 : pps >= 0.5 ? 120 : 300;
    let h = "";
    for (let s = 0; s <= W + 1e-6; s += step) {
      h += `<span class="tick" style="left:${s * pps}px">${mmss(s)}</span>`;
      if (s + step / 2 <= W) h += `<span class="dot" style="left:${(s + step / 2) * pps}px"></span>`;
    }
    ruler.innerHTML = h;
  }
  const thumbAt = (src) => thumbs[clamp(Math.round(src / thumbStep), 0, Math.max(0, thumbs.length - 1))];
  // A frame as a tile's background: a piece of the server's filmstrip (strip, one picture for the whole
  // video, lib/editing/filmstrip.js), else a frame drawn here (computers only; iPhone Safari draws none).
  function frameStyle(src, bw, bh) {
    if (strip) {
      const k = clamp(Math.round(src / strip.step), 0, strip.count - 1), sc_ = Math.max(bw / strip.w, bh / strip.h);
      const fw = strip.w * sc_, fh = strip.h * sc_, x = (k % strip.cols) * fw + (fw - bw) / 2, y = Math.floor(k / strip.cols) * fh + (fh - bh) / 2;
      return `background-image:var(--he-strip);background-size:${(strip.cols * fw).toFixed(1)}px auto;background-position:-${x.toFixed(1)}px -${y.toFixed(1)}px`;
    }
    const img = thumbAt(src);
    return img ? `background-image:url(${img})` : "";
  }
  function tilesFor(s, w) {
    const n = Math.min(400, Math.max(1, Math.ceil(w / TW))), th = geo().th; let h = "";
    for (let k = 0; k < n; k++) h += `<i style="width:${TW}px;${frameStyle(s.in + (((k + 0.5) * TW) / pps) * s.speed, TW, th)}"></i>`;
    return h;
  }
  const isSel = (k, id) => !!sel && sel.k === k && sel.id === id;
  function renderLane() {
    let h = "", a = 0;
    segs.forEach((s, i) => {
      const w = len(s) * pps;
      h += `<div class="seg${isSel("seg", s.id) ? " sel" : ""}" data-id="${s.id}" style="left:${a * pps}px;width:${w}px">`
        + `<div class="tiles">${tilesFor(s, w)}</div><span class="badge">${len(s).toFixed(1)}s</span>`
        + (s.speed !== 1 || shiftOf(s) ? `<span class="spd">${s.speed !== 1 ? fmtX(s.speed) : ""}${shiftOf(s) ? " ♪" : ""}</span>` : "")
        + `<div class="handle l" data-h="l"></div><div class="handle r" data-h="r"></div></div>`;
      if (i > 0) h += `<i class="join" style="left:${a * pps}px"></i>`;
      a += len(s);
    });
    lane.innerHTML = h;
  }
  function renderOvLane(rows) {
    const g = geo();
    olane.innerHTML = ovs.map((o) => `<div class="oclip${isSel("ov", o.id) ? " sel" : ""}" data-id="${o.id}" style="left:${o.start * pps}px;width:${o.len * pps}px;top:${rows.map[o.id] * g.row}px;height:${g.oh}px;background-image:url(${imgs[o.img]})">`
      + `<span class="badge">${o.len.toFixed(1)}s</span><div class="handle l" data-h="l"></div><div class="handle r" data-h="r"></div></div>`).join("");
  }
  function fitFrame() {
    const sw = stage.clientWidth, sh = stage.clientHeight, vw = v.videoWidth || 9, vh = v.videoHeight || 16, k = Math.min(sw / vw, sh / vh);
    frameW = vw * k; frameH = vh * k;
    Object.assign(frame.style, { left: (sw - frameW) / 2 + "px", top: (sh - frameH) / 2 + "px", width: frameW + "px", height: frameH + "px" });
    ovs.forEach((o) => placeOv(o));
  }
  function renderFrame() {
    frame.querySelectorAll(".ov").forEach((e) => e.remove());
    ovs.forEach((o) => {
      const d = document.createElement("div"), on_ = isSel("ov", o.id);
      d.className = "ov" + (on_ ? " sel" : ""); d.dataset.id = o.id;
      d.innerHTML = `<img src="${imgs[o.img]}" alt="" draggable="false">`
        + (on_ ? `<button class="ox" aria-label="${t("حذف تصویر", "Delete overlay")}">×</button><span class="osc" role="img" aria-label="${t("تغییر اندازه", "Resize")}">${SCALE_ICON}</span>` : "");
      frame.appendChild(d); placeOv(o, d);
    });
    showOvs();
  }
  function placeOv(o, d) {
    d = d || frame.querySelector(`.ov[data-id="${o.id}"]`); if (!d) return;
    const w = o.w * frameW, h = w * o.ar;
    Object.assign(d.style, { left: o.x * frameW - w / 2 + "px", top: o.y * frameH - h / 2 + "px", width: w + "px", height: h + "px" });
  }
  function showOvs() {
    frame.querySelectorAll(".ov").forEach((d) => { const o = ovs.find((x) => x.id === +d.dataset.id); d.hidden = !(o && tnow >= o.start - 1e-6 && tnow < o.start + o.len); });
  }
  function render() {
    if (dead || (gesture && gesture.type !== "pan")) return; // a gesture owns the timeline until it ends
    app.classList.toggle("panelOpen", !!panelOpen && !desk.matches);
    const rows = layout(); fitFrame(); renderRuler(); renderLane(); renderOvLane(rows); renderFrame();
    renderTools(); renderPanel(); setScroll(tnow * pps); updateTC();
  }
  // light update while something is being dragged: positions only, the dragged piece's filmstrip redrawn
  function relayout(changedId) {
    // the ruler is rebuilt once the drag ends (endTrim renders): rebuilding it on every move made trimming stutter on a phone
    layout(); if (!gesture) renderRuler();
    let a = 0;
    segs.forEach((s) => {
      const el = lane.querySelector(`.seg[data-id="${s.id}"]`), w = len(s) * pps;
      if (el) {
        el.style.left = a * pps + "px"; el.style.width = w + "px";
        el.querySelector(".badge").textContent = len(s).toFixed(1) + "s";
        const sp = el.querySelector(".spd"); if (sp) sp.textContent = fmtX(s.speed);
        if (s.id === changedId) el.querySelector(".tiles").innerHTML = tilesFor(s, w);
      }
      a += len(s);
    });
    const joins = lane.querySelectorAll(".join"); let b = 0;
    segs.forEach((s, i) => { if (i > 0 && joins[i - 1]) joins[i - 1].style.left = b * pps + "px"; b += len(s); });
  }
  function updateTC() {
    $("tc").innerHTML = `${mmss(tnow)} <span>/ ${mmss(total())}</span>`;
    showOvs(); showSub();
    const sp = $("tools").querySelector('[data-a="split"]'); if (sp) sp.disabled = !canSplit();
  }

  /* ---------- tool bar: changes with the selection, as in CapCut ---------- */
  const tool = (a, label, icon, cls) => `<button class="tool${cls ? " " + cls : ""}" data-a="${a}">${svg(icon)}${label}</button>`;
  const back = (a, icon) => `<button class="tool back" data-a="${a}" aria-label="${t("برگشت", "Back")}">${svg(icon || "back")}</button>`;
  function canSplit() {
    const L = locate(tnow); if (!L) return false;
    const o = selOv();
    if (o) return tnow - o.start >= OVMIN && o.start + o.len - tnow >= OVMIN;
    const s = selSeg(); if (s && L.s.id !== s.id) return false;
    return (L.src - L.s.in) / L.s.speed >= MIN && (L.s.out - L.src) / L.s.speed >= MIN;
  }
  function renderTools() {
    const T = {
      split: t("برش", "Split"), speed: t("سرعت", "Speed"), tin: t("کوتاه از اول", "Trim start"), tout: t("کوتاه از آخر", "Trim end"),
      del: t("حذف", "Delete"), oadd: t("افزودن تصویر", "Add overlay"), edit: t("ویرایش", "Edit"), overlay: t("تصویر روی ویدیو", "Overlay"), list: t("لیست برش", "Cut list"),
    };
    let h;
    if (selSeg()) h = back("back") + tool("split", T.split, "split") + tool("speed", T.speed, "speed") + tool("tin", T.tin, "tin") + tool("tout", T.tout, "tout") + tool("del", T.del, "del", "danger");
    else if (selOv()) h = back("oback", "back2") + tool("oadd", T.oadd, "add") + tool("split", T.split, "split") + tool("odel", T.del, "del", "danger");
    else if (bar === "overlay") h = back("root", "back2") + tool("oadd", T.oadd, "add");
    else h = tool("edit", T.edit, "edit") + tool("split", T.split, "split") + tool("speed", T.speed, "speed") + tool("overlay", T.overlay, "overlay") + tool("list", T.list, "list");
    $("tools").innerHTML = h;
  }
  const ACTIONS = {
    edit() { const L = locate(tnow); if (L) select({ k: "seg", id: L.s.id }); },
    split() { selOv() ? splitOv() : split(); },
    speed() { const L = locate(tnow); if (!selSeg() && L) sel = { k: "seg", id: L.s.id }; if (!desk.matches) panelOpen = "speed"; render(); },
    overlay() { bar = "overlay"; render(); },
    oadd() { if (ovs.length >= MAX_OVERLAYS) return toast(t(`حداکثر ${MAX_OVERLAYS} تصویر`, `At most ${MAX_OVERLAYS} overlays`)); $("ofile").click(); },
    odel() { delOv(); },
    del() { del(); },
    tin() { trimTo("in"); }, tout() { trimTo("out"); },
    back() { select(null); }, oback() { sel = null; bar = "overlay"; render(); }, root() { bar = "root"; render(); },
    list() { showList(false); },
    spok() { panelOpen = null; render(); },
    centre() { const o = selOv(); if (!o) return; const b = snap(); o.x = o.y = 0.5; commit(b); render(); },
  };
  function onAction(e) { const b = e.target.closest("button[data-a]"); if (b && !b.disabled && ACTIONS[b.dataset.a]) ACTIONS[b.dataset.a](); }
  $("tools").addEventListener("click", onAction);
  panel.addEventListener("click", onAction);

  /* ---------- inspector (desktop, always shown) and the speed panel (phone, opened from Speed) ---------- */
  const x2pos = (x) => { let k = 0; while (k < 4 && x > ANCH[k + 1]) k++; return (k + (x - ANCH[k]) / (ANCH[k + 1] - ANCH[k])) / 5; };
  function pos2x(p) { const k = Math.min(4, Math.floor(p * 5)), f = p * 5 - k, x = ANCH[k] + (ANCH[k + 1] - ANCH[k]) * f; return x < 10 ? Math.max(0.1, Math.round(x * 100) / 100) : Math.round(x); }
  const at = (p) => `calc(11px + ${p} * (100% - 22px))`;
  function speedHTML(s, sheet) {
    return `<div class="speed" dir="ltr"><div class="sph"><label class="chk"><input type="checkbox" id="he-spPitch"${s.pitch ? " checked" : ""}>${t("تغییر زیر و بمی صدا", "Change audio pitch")}</label>`
      + (sheet ? `<b>${t("سرعت", "Speed")}</b><button class="icon" data-a="spok" aria-label="${t("تمام", "Done")}">${svg("ok")}</button>` : "") + `</div>`
      + `<div class="spdur" id="he-spDur" dir="${opts.rtl ? "rtl" : "ltr"}"></div>`
      + `<div class="spsl"><span class="bubble" id="he-spBub"></span><div class="ticks"></div>`
      + `<input type="range" id="he-spR" min="0" max="10000" step="1" value="${Math.round(x2pos(s.speed) * 10000)}" aria-label="${t("سرعت", "Speed")}">`
      + `<div class="lbl">${ANCH.map((a, k) => `<span style="left:${at(k / 5)}">${a}x</span>`).join("")}</div></div>`
      // fine steps and a typed speed: the slider alone moved in tenths
      + `<div class="spfine"><button class="pill ghost" data-sp="-0.1">−0.1</button><button class="pill ghost" data-sp="-0.01">−0.01</button>`
      + `<input type="number" id="he-spN" min="0.1" max="100" step="0.01" inputmode="decimal" value="${s.speed}" aria-label="${t("سرعت", "Speed")}">`
      + `<button class="pill ghost" data-sp="0.01">+0.01</button><button class="pill ghost" data-sp="0.1">+0.1</button></div>`
      + (desk.matches ? `<p class="spnote">${t("پیش‌نمایش حداکثر ۱۶ برابر پخش می‌شه؛ فایل نهایی با همین سرعتی که انتخاب کردی ساخته می‌شه.", "The preview plays at most 16x; the final file is made at the exact speed.")}</p>` : "")
      + pitchHTML(s) + `</div>`;
  }
  // Premiere's Pitch Shifter for the clip's voice (Hamed, 28 Dec 2026: «pitch shifter options of voice like what we have
  // in premiere to apply on voice when we have higher speed», then a screenshot of Premiere's panel: «i need something
  // like this»): on/off, presets, Pitch Transpose (semitones, cents, ratio), Precision, Pitch Settings with «Use
  // appropriate default settings». Premiere's Splicing Frequency and Overlapping belong to its own engine; ours
  // (rubberband) has a window length and transients handling in their place, offered under the same heading. The
  // browser's player cannot shift pitch by itself, so «Play sample» has the server make the clip's sound with the same
  // filter the version is rendered with (english-sugimotovisa hand_edit.py `voice_filter`).
  const sign = (n) => (n > 0 ? "+" + n : String(n));
  const ratioOf = (s) => Math.pow(2, shiftOf(s) / 12).toFixed(4);
  const PS_PRESETS = [
    { k: "default", fa: "پیش‌فرض", en: "Default", semi: 0, cent: 0 },
    { k: "deep1", fa: "کمی بم‌تر", en: "Slightly deeper", semi: -1, cent: 0 },
    { k: "deep3", fa: "بم‌تر", en: "Deeper", semi: -3, cent: 0 },
    { k: "high1", fa: "کمی زیرتر", en: "Slightly higher", semi: 1, cent: 0 },
    { k: "high3", fa: "زیرتر", en: "Higher", semi: 3, cent: 0 },
  ];
  const seg3 = (id, cur, opts3) => `<div class="seg3" id="he-${id}">` + opts3.map(([v, fa, en]) => `<button class="pill${cur === v ? " on" : " ghost"}" data-v="${v}">${t(fa, en)}</button>`).join("") + `</div>`;
  function pitchHTML(s) {
    const preset = (PS_PRESETS.find((p) => p.semi === s.semi && p.cent === s.cent) || { k: "custom" }).k;
    return `<div class="pshift${s.ps ? "" : " off"}"><div class="psh">`
      + `<label class="pson" title="${t("روشن / خاموش", "On / off")}"><input type="checkbox" id="he-psOn"${s.ps ? " checked" : ""}><span>⏻</span></label>`
      + `<b>${t("تغییر زیر و بمی صدا (Pitch Shifter)", "Pitch Shifter")}</b>`
      + `<select id="he-psPreset" aria-label="${t("پیش‌تنظیم", "Presets")}">` + PS_PRESETS.map((p) => `<option value="${p.k}"${p.k === preset ? " selected" : ""}>${t(p.fa, p.en)}</option>`).join("")
      + (preset === "custom" ? `<option value="custom" selected>${t("دلخواه", "Custom")}</option>` : "") + `</select></div>`
      + `<div class="psbody"><h4>${t("جابه‌جایی زیر و بمی", "Pitch Transpose")}</h4>`
      + `<div class="psrow"><span>${t("نیم‌پرده", "Semi-tones")}</span><button class="pill ghost" data-ps="semi:-1">−</button>`
      + `<input type="range" id="he-psSemi" min="-12" max="12" step="1" value="${s.semi}"><button class="pill ghost" data-ps="semi:1">+</button><b id="he-psSemiV">${sign(s.semi)}</b></div>`
      + `<div class="psrow"><span>${t("سِنت", "Cents")}</span><button class="pill ghost" data-ps="cent:-1">−</button>`
      + `<input type="range" id="he-psCent" min="-100" max="100" step="1" value="${s.cent}"><button class="pill ghost" data-ps="cent:1">+</button><b id="he-psCentV">${sign(s.cent)}</b></div>`
      + `<div class="psrow"><span>${t("نسبت", "Ratio")}</span><b class="ratio" id="he-psRatio">${ratioOf(s)}</b></div>`
      + `<h4>${t("دقت", "Precision")}</h4>` + seg3("psPrec", s.prec, [["low", "کم", "Low"], ["medium", "متوسط", "Medium"], ["high", "زیاد", "High"]])
      + `<h4>${t("تنظیمات زیر و بمی", "Pitch Settings")}</h4>`
      + `<label class="chk"><input type="checkbox" id="he-psAuto"${s.auto ? " checked" : ""}>${t("تنظیمات پیش‌فرض مناسب", "Use appropriate default settings")}</label>`
      + `<div class="psset${s.auto ? " dim" : ""}">`
      + `<div class="psrow"><span>${t("طول برش (به‌جای Splicing Frequency)", "Window (for Splicing Frequency)")}</span></div>`
      + seg3("psWin", s.win, [["short", "کوتاه · فرکانس بالا", "Short · high frequency"], ["standard", "معمولی", "Standard"], ["long", "بلند · فرکانس پایین", "Long · low frequency"]])
      + `<div class="psrow"><span>${t("نرمی هم‌پوشانی (به‌جای Overlapping)", "Transients (for Overlapping)")}</span></div>`
      + seg3("psTr", s.trans, [["crisp", "تیز · هم‌پوشانی کم", "Crisp · less overlap"], ["mixed", "میانه", "Mixed"], ["smooth", "نرم · هم‌پوشانی زیاد", "Smooth · more overlap"]])
      + `</div>`
      + `<label class="chk"><input type="checkbox" id="he-psForm"${s.formant ? " checked" : ""}>${t("حفظ رنگ صدا (فرمنت)؛ صدا طبیعی‌تر می‌مونه", "Preserve formants (the voice stays natural)")}</label></div>`
      + `<div class="prow"><button class="pill ghost" id="he-psPlay">${t("پخش نمونهٔ صدا", "Play a sample")}</button></div>`
      + `<p class="spnote">${t("پخش ویرایشگر فقط سرعت رو اعمال می‌کنه؛ تغییر زیر و بمی رو با «پخش نمونه» بشنو. نسخه‌ای که ساخته می‌شه همین صدا رو داره.", "The editor's playback applies the speed only; hear the pitch shift with «Play a sample». The version is made with this same sound.")}</p></div>`;
  }
  let sample = null;
  function playSample(s, btn) {
    pause();
    if (sample) { sample.pause(); sample = null; }
    const L = locate(tnow), from = L && L.s.id === s.id ? L.src : s.in;
    const v = voiceOf(s);
    const q = new URLSearchParams({ from: from.toFixed(3), to: s.out.toFixed(3), speed: String(s.speed), pitch: v.pitch ? "1" : "0", shift: v.shift.toFixed(2), formant: v.formant ? "1" : "0", prec: v.prec, ...(v.auto ? {} : { window: v.window, transients: v.transients }) });
    const a = new Audio(opts.src.replace("/media?", "/voice-sample?") + "&" + q);
    sample = a;
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = t("…در حال ساختن نمونه", "Making the sample…");
    const done = () => { btn.disabled = false; btn.textContent = label; };
    a.addEventListener("playing", done, { once: true });
    a.addEventListener("error", () => { done(); toast(t("نمونه ساخته نشد", "The sample could not be made")); }, { once: true });
    a.play().catch(() => {});
  }
  function bindSpeed(s) {
    const r = $("spR"); if (!r) return;
    let before = null, src0 = null;
    const show = () => {
      $("spDur").innerHTML = `${t("مدت", "Duration")}: <span dir="ltr">${(s.out - s.in).toFixed(1)}s <span class="arr">→</span> <b>${len(s).toFixed(1)}s</b></span>`;
      const b = $("spBub"); b.textContent = fmtX(s.speed); b.style.left = at(x2pos(s.speed));
      r.setAttribute("aria-valuetext", fmtX(s.speed));
    };
    show();
    r.addEventListener("input", () => {
      if (before === null) { before = snap(); pause(); const L = locate(tnow); src0 = L && L.s.id === s.id ? L.src : null; }
      s.speed = pos2x(r.value / 10000);
      tnow = src0 !== null ? startOf(segIdx(s.id)) + (src0 - s.in) / s.speed : Math.min(tnow, total());
      relayout(s.id); setScroll(tnow * pps); updateTC(); show();
    });
    r.addEventListener("change", () => { if (before !== null) { commit(before); before = null; render(); } });
    $("spPitch").onchange = (e) => { const b = snap(); s.pitch = e.target.checked; commit(b); };
    const setSpeed = (x) => {
      const b = snap(), L = locate(tnow), src = L && L.s.id === s.id ? L.src : null;
      s.speed = clamp(Math.round(x * 100) / 100, 0.1, 100);
      tnow = src !== null ? startOf(segIdx(s.id)) + (src - s.in) / s.speed : Math.min(tnow, total());
      commit(b); render();
    };
    const n = $("spN");
    // a typed speed, Persian or Arabic digits and decimal marks too
    const latin = (x) => String(x).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[٫,]/, ".");
    if (n) n.addEventListener("change", () => { const x = parseFloat(latin(n.value)); if (x > 0) setSpeed(x); else n.value = s.speed; });
    for (const b of panel.querySelectorAll("[data-sp]")) b.addEventListener("click", () => { pause(); setSpeed(s.speed + Number(b.dataset.sp)); });
    // the Pitch Shifter
    const setVoice = (ch) => { const b = snap(); Object.assign(s, ch); commit(b); render(); };
    const shiftTo = (semi, cent) => setVoice({ semi: clamp(semi, -12, 12), cent: clamp(cent, -100, 100), ps: true });
    const semiR = $("psSemi"), centR = $("psCent");
    if (!semiR) return;
    const live = () => {
      $("psSemiV").textContent = sign(+semiR.value); $("psCentV").textContent = sign(+centR.value);
      $("psRatio").textContent = Math.pow(2, (+semiR.value + +centR.value / 100) / 12).toFixed(4);
    };
    semiR.addEventListener("input", live); centR.addEventListener("input", live);
    semiR.addEventListener("change", () => shiftTo(+semiR.value, +centR.value));
    centR.addEventListener("change", () => shiftTo(+semiR.value, +centR.value));
    for (const b of panel.querySelectorAll("[data-ps]")) b.addEventListener("click", () => {
      const [k, d] = b.dataset.ps.split(":");
      if (k === "semi") shiftTo(s.semi + +d, s.cent);
      else shiftTo(s.semi, s.cent + +d);
    });
    $("psOn").onchange = (e) => setVoice({ ps: e.target.checked });
    $("psPreset").onchange = (e) => { const p = PS_PRESETS.find((x) => x.k === e.target.value); if (p) shiftTo(p.semi, p.cent); };
    const pick = (id, key) => { for (const b of $(id).querySelectorAll("[data-v]")) b.addEventListener("click", () => setVoice({ [key]: b.dataset.v, ...(key === "prec" ? {} : { auto: false }) })); };
    pick("psPrec", "prec"); pick("psWin", "win"); pick("psTr", "trans");
    $("psAuto").onchange = (e) => setVoice(e.target.checked ? { auto: true, win: "standard", trans: "crisp" } : { auto: false });
    $("psForm").onchange = (e) => setVoice({ formant: e.target.checked });
    $("psPlay").onclick = (e) => playSample(s, e.currentTarget);
  }
  function renderPanel() {
    const s = selSeg(), o = selOv();
    if (!desk.matches) {
      if (panelOpen === "speed" && s) { panel.classList.add("open"); panel.innerHTML = speedHTML(s, true); bindSpeed(s); }
      else { panelOpen = null; app.classList.remove("panelOpen"); panel.classList.remove("open"); panel.innerHTML = ""; }
      return;
    }
    panel.classList.add("open");
    if (s) {
      const i = segIdx(s.id);
      panel.innerHTML = `<h3>${t(`تکهٔ ${i + 1} از ${segs.length}`, `Clip ${i + 1} of ${segs.length}`)}</h3><dl>`
        + `<dt>${ORIGINAL ? t("در فیلم اصلی از", "In the original from") : t("شروع در نسخه", "In the version from")}</dt><dd>${exact(s.in)}</dd><dt>${t("تا", "to")}</dt><dd>${exact(s.out)}</dd>`
        + `<dt>${t("روی خط زمان", "On the timeline")}</dt><dd>${exact(startOf(i))} – ${exact(startOf(i) + len(s))}</dd></dl>`
        + speedHTML(s, false)
        + `<div class="prow"><button class="pill ghost" data-a="split">${t("برش", "Split")}</button><button class="pill danger" data-a="del">${t("حذف", "Delete")}</button></div>`;
      bindSpeed(s);
    } else if (o) {
      panel.innerHTML = `<h3>${t("تصویر روی ویدیو", "Overlay")}</h3><dl><dt>${t("فایل", "File")}</dt><dd>${esc(o.name)}</dd>`
        + `<dt>${t("نمایش", "Shows")}</dt><dd>${exact(o.start)} – ${exact(o.start + o.len)}</dd>`
        + `<dt>${t("جا", "Position")}</dt><dd>${Math.round(o.x * 100)}%, ${Math.round(o.y * 100)}%</dd></dl>`
        + `<label class="hint" for="he-ovSize">${t("اندازه", "Size")}: <b id="he-ovSizeV">${Math.round(o.w * 100)}%</b> ${t("از عرض تصویر", "of the frame width")}</label>`
        + `<input class="range" dir="ltr" type="range" id="he-ovSize" min="5" max="150" value="${Math.round(o.w * 100)}">`
        + `<p class="hint">${t("روی پیش‌نمایش بکشش تا جابه‌جا بشه؛ دستگیرهٔ گوشه اندازه‌ش رو عوض می‌کنه. روی خط‌های وسط می‌چسبه.", "Drag it on the preview to move it; the corner handle resizes it. It snaps to the centre lines.")}</p>`
        + `<div class="prow"><button class="pill ghost" data-a="centre">${t("وسط", "Centre")}</button><button class="pill danger" data-a="odel">${t("حذف", "Delete")}</button></div>`;
      let before = null;
      $("ovSize").addEventListener("input", (e) => { if (before === null) before = snap(); o.w = e.target.value / 100; placeOv(o); $("ovSizeV").textContent = e.target.value + "%"; });
      $("ovSize").addEventListener("change", () => { if (before !== null) { commit(before); before = null; } });
    } else {
      const removed = dur - segs.reduce((a, s) => a + s.out - s.in, 0);
      panel.innerHTML = `<h3>${esc(opts.title || "")}</h3><dl><dt>${t("تکه‌ها", "Pieces")}</dt><dd>${segs.length}</dd><dt>${t("مدت", "Length")}</dt><dd>${exact(total())}</dd>`
        + `<dt>${t("حذف‌شده", "Removed")}</dt><dd>${Math.max(0, removed).toFixed(1)} s</dd><dt>${t("تصویرها", "Overlays")}</dt><dd>${ovs.length}</dd></dl>`
        + `<p class="hint">${t("روی یک تکه بزن تا انتخاب بشه. تکه رو بکش تا جابه‌جا بشه؛ لبه‌های سفیدش رو بکش تا کوتاه بشه. خط زمان خالی یا خط‌کش رو بکش تا جلو و عقب بری.", "Click a clip to select it. Drag a clip to move it; drag its white edges to trim. Drag the empty timeline or the ruler to scrub.")}</p>`
        + (ORIGINAL
          ? `<p class="hint">${t("این ویرایشگر روی کل فیلم اصلی کار می‌کنه و تکه‌ها همون برش اتوماتیک‌اند. لبهٔ هر تکه رو بکش تا چیزی که برش حذف کرده برگرده، یا بیشتر حذف بشه.", "The editor works on the whole original footage, and the clips are the automatic cut. Drag a clip's edge to bring back what the cut removed, or to remove more.")}</p>`
          : `<p class="hint">${t("این ویرایشگر روی همین نسخه کار می‌کنه: چیزی که برش اتوماتیک حذف کرده اینجا نیست.", "The editor works on this version: what the automatic cut removed is not here.")}</p>`)
        + `<div class="keys"><kbd>Space</kbd><span>${t("پخش / توقف", "Play / pause")}</span><kbd>S</kbd><span>${t("برش در جای خط پخش", "Split at the playhead")}</span>`
        + `<kbd>Delete</kbd><span>${t("حذف انتخاب‌شده", "Delete the selection")}</span><kbd>← →</kbd><span>${t("یک فریم (با Shift یک ثانیه)", "One frame (Shift: one second)")}</span>`
        + `<kbd>⌘Z / Ctrl+Z</kbd><span>${t("برگرداندن (با Shift دوباره)", "Undo (Shift: redo)")}</span><kbd>+ −</kbd><span>${t("بزرگ و کوچک کردن خط زمان", "Zoom the timeline")}</span><kbd>Esc</kbd><span>${t("لغو انتخاب", "Deselect")}</span></div>`;
    }
  }

  /* ---------- edits ---------- */
  function select(s) { sel = s; if (!s || s.k !== "seg") panelOpen = null; if (s && s.k === "ov") bar = "overlay"; if (!s && bar !== "overlay") bar = "root"; render(); }
  function split() {
    pause(); const L = locate(tnow); if (!L || !canSplit()) { toast(t("خط پخش رو از لبهٔ تکه دور کن", "Move the playhead away from the clip edge")); return; }
    const { i, s, src } = L, b = snap();
    segs.splice(i, 1, { ...s, id: nextId++, out: src }, { ...s, id: nextId++, in: src });
    sel = { k: "seg", id: segs[i + 1].id }; commit(b); render(); toast(t("برش خورد", "Split"));
  }
  function del() {
    const s = selSeg(); if (!s) return;
    if (segs.length === 1) { toast(t("این آخرین تکه‌ست؛ کوتاهش کن", "This is the last piece; trim it instead")); return; }
    const i = segIdx(s.id), b = snap(), a = startOf(i);
    segs.splice(i, 1); sel = null; panelOpen = null; commit(b);
    tnow = Math.min(a, Math.max(0, total() - 1 / FPS)); render(); seekVideo(); toast(t("حذف شد", "Deleted"));
  }
  function trimTo(edge) {
    const s = selSeg(); if (!s) return; const i = segIdx(s.id), L = locate(tnow);
    if (!L || L.s.id !== s.id) { toast(t("خط پخش رو داخل تکهٔ انتخاب‌شده بذار", "Put the playhead inside the selected clip")); return; }
    const b = snap();
    if (edge === "in") { if (s.out - L.src < MIN) return; s.in = L.src; tnow = startOf(i); }
    else { if (L.src - s.in < MIN) return; s.out = L.src; tnow = startOf(i) + len(s) - 1 / FPS; }
    commit(b); render(); seekVideo();
  }
  function splitOv() {
    const o = selOv(); if (!o || !canSplit()) { toast(t("خط پخش رو داخل تصویر بذار", "Move the playhead inside the overlay")); return; }
    const b = snap(), cut = tnow - o.start, o2 = { ...o, id: nextId++, start: tnow, len: o.len - cut };
    o.len = cut; ovs.push(o2); sel = { k: "ov", id: o2.id }; commit(b); render(); toast(t("برش خورد", "Split"));
  }
  function delOv() {
    const o = selOv(); if (!o) return; const b = snap();
    ovs = ovs.filter((x) => x.id !== o.id); sel = null; commit(b); render(); toast(t("تصویر حذف شد", "Overlay deleted"));
  }
  // a picture is shrunk on the device to at most 1600 px (PNG keeps its transparency) before it is kept
  function readPicture(f) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => {
        const k = Math.min(1, OV_PX / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        const png = /png|gif|webp/.test(f.type);
        res({ data: c.toDataURL(png ? "image/png" : "image/jpeg", 0.9), ar: c.height / c.width });
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("bad picture")); };
      img.src = url;
    });
  }
  $("ofile").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      const p = await readPicture(f), key = "i" + nextId++ + "-" + Math.random().toString(36).slice(2).padEnd(8, "0").slice(0, 8);
      imgs[key] = p.data;
      const b = snap(), start = tnow >= total() - OVMIN ? 0 : tnow;
      const o = { id: nextId++, img: key, name: f.name.slice(0, 80), ar: p.ar, start, len: Math.max(OVMIN, Math.min(3, total() - start)), x: 0.5, y: 0.62, w: 0.7 };
      ovs.push(o); sel = { k: "ov", id: o.id }; bar = "overlay"; commit(b); render(); toast(t("تصویر اضافه شد", "Overlay added"));
    } catch (err) { toast(t("این تصویر اینجا باز نمی‌شه", "This picture can't be opened here")); }
  };
  $("addRow").onclick = () => ACTIONS.oadd();

  /* ---------- timeline: scroll = scrub ---------- */
  function setScroll(x) { lastSet = Math.round(x); sc.scrollLeft = x; }
  let scrubRAF = 0;
  sc.addEventListener("scroll", () => {
    if (Math.abs(sc.scrollLeft - lastSet) <= 1) return;
    if (gesture && gesture.type !== "pan") return;
    if (playing) pause();
    tnow = clamp(sc.scrollLeft / pps, 0, total()); updateTC();
    if (!scrubRAF) scrubRAF = requestAnimationFrame(() => { scrubRAF = 0; seekVideo(); });
  }, { passive: true });

  // taps select; a long press (or a mouse drag) moves; handles trim
  tlEl.addEventListener("click", (e) => {
    if (Date.now() - quietClick < 400 || e.target.closest(".handle,#he-addRow")) return;
    const seg = e.target.closest(".seg"), oc = e.target.closest(".oclip");
    if (seg) return select(isSel("seg", +seg.dataset.id) ? null : { k: "seg", id: +seg.dataset.id });
    if (oc) return select(isSel("ov", +oc.dataset.id) ? null : { k: "ov", id: +oc.dataset.id });
    if (e.target.closest("#he-ruler")) return;
    if (sel) select(null);
  });
  tlEl.addEventListener("contextmenu", (e) => e.preventDefault());
  // once a drag has started the page must not scroll under the finger
  on(document, "touchmove", (e) => { if (gesture && gesture.type !== "pan") e.preventDefault(); }, { passive: false });

  function press(e, begin) {
    // touch: hold still 300 ms, then the drag starts (moving earlier is a normal scroll); mouse: starts after 4 px
    const id = e.pointerId, x0 = e.clientX, y0 = e.clientY, touch = e.pointerType !== "mouse";
    let timer = 0, done = false;
    const stop = () => { clearTimeout(timer); removeEventListener("pointermove", mv); removeEventListener("pointerup", stop); removeEventListener("pointercancel", stop); };
    const go = (x, y) => { if (done || dead) return; done = true; stop(); begin(x, y, id); };
    const mv = (ev) => { if (ev.pointerId !== id) return; const d = Math.hypot(ev.clientX - x0, ev.clientY - y0); if (touch) { if (d > 10) stop(); } else if (d > 4) go(ev.clientX, ev.clientY); };
    addEventListener("pointermove", mv); addEventListener("pointerup", stop); addEventListener("pointercancel", stop);
    if (touch) timer = setTimeout(() => go(x0, y0), 300);
  }
  const laneX = (cx) => cx - sc.getBoundingClientRect().left + sc.scrollLeft - pad; // timeline px under a screen x
  const playheadX = () => sc.scrollLeft; // timeline px under the playhead
  function snapX(x, extra) {
    // snap an edge to the playhead or a clip boundary, with a tick on phones
    for (const p of [playheadX(), ...(extra || [])]) if (Math.abs(x - p) < SNAP) { if (gesture && gesture.snapped !== p) { gesture.snapped = p; buzz(8); } return p; }
    if (gesture) gesture.snapped = null;
    return x;
  }
  const boundaries = () => { const b = [0]; let a = 0; segs.forEach((s) => { a += len(s); b.push(a * pps); }); return b; };

  tlEl.addEventListener("pointerdown", (e) => {
    if (gesture || pinch) return;
    const h = e.target.closest(".handle");
    if (h) { e.preventDefault(); e.stopPropagation(); return h.closest(".oclip") ? startOvTrim(e, h) : startTrim(e, h); }
    const seg = e.target.closest(".seg"), oc = e.target.closest(".oclip");
    if (seg && segs.length > 1) return press(e, (x, y, id) => startReorder(segIdx(+seg.dataset.id), x, id));
    if (oc) return press(e, (x, y, id) => startOvMove(+oc.dataset.id, x, id));
    if (e.pointerType === "mouse" && e.button === 0 && !e.target.closest("#he-addRow")) {
      // desktop: grab the timeline to scrub; a click on the ruler jumps there
      if (e.target.closest("#he-ruler")) { pause(); tnow = clamp(laneX(e.clientX) / pps, 0, total()); setScroll(tnow * pps); updateTC(); seekVideo(); }
      const x0 = e.clientX, s0 = sc.scrollLeft;
      gesture = { type: "pan", pid: e.pointerId, x: e.clientX, move(cx) { sc.scrollLeft = s0 - (cx - x0); }, end() {} };
    }
  });
  // a phone sends several moves per screen frame: only the last one of each frame is drawn
  let moveRaf = 0;
  on(window, "pointermove", (e) => {
    if (!gesture || gesture.pid !== e.pointerId) return;
    gesture.x = e.clientX;
    if (!moveRaf) moveRaf = requestAnimationFrame(() => { moveRaf = 0; if (gesture) gesture.move(gesture.x); });
  });
  function endGesture(e) {
    if (!gesture || gesture.pid !== e.pointerId) return;
    const g = gesture; g.active = false;
    if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; g.move(g.x); }
    if (g.type !== "pan") quietClick = Date.now();
    g.end();
    if (gesture === g) gesture = null;
  }
  on(window, "pointerup", endGesture); on(window, "pointercancel", endGesture);

  // near the timeline's edges the view scrolls by itself while dragging, faster the closer the finger is
  function edgeTick() {
    const g = gesture; if (!g || !g.active || dead) return;
    const r = tlEl.getBoundingClientRect(), E = 48, inL = g.x < r.left + E, inR = g.x > r.right - E;
    // a drag that starts inside an edge zone (a handle at the screen edge) scrolls only once the finger has left it and come back
    if (g.armL === undefined) { g.armL = !inL; g.armR = !inR; }
    if (!inL) g.armL = true;
    if (!inR) g.armR = true;
    let d = 0;
    if (inL && g.armL) d = -Math.ceil((r.left + E - g.x) / 3);
    else if (inR && g.armR) d = Math.ceil((g.x - (r.right - E)) / 3);
    if (d) g.scroll(d);
    requestAnimationFrame(edgeTick);
  }

  /* trim a clip by its white edges; the right edge pushes the clips after it live (ripple) */
  function startTrim(e, h) {
    pause();
    const el = h.closest(".seg"), i = segIdx(+el.dataset.id), s = segs[i];
    gesture = { type: "trim", pid: e.pointerId, x: e.clientX, active: true, edge: h.dataset.h, el, s, in0: s.in, out0: s.out,
      left0: startOf(i) * pps, x0: laneX(e.clientX), before: snap(),
      scroll(d) { setScroll(sc.scrollLeft + d); this.move(this.x); },
      move: moveTrim, end: endTrim };
    edgeTick();
  }
  function moveTrim(cx) {
    const g = gesture, s = g.s, dx = laneX(cx) - g.x0;
    if (g.edge === "r") {
      const end = snapX(g.left0 + ((g.out0 - g.in0) / s.speed) * pps + dx);
      s.out = clamp(g.in0 + ((end - g.left0) / pps) * s.speed, s.in + MIN * s.speed, dur);
      relayout(s.id); seekTo(Math.max(s.in, s.out - 1 / FPS));
    } else {
      // the clip's right end stays put while its start follows the finger; the gap closes on release
      const st = snapX(g.left0 + dx);
      s.in = clamp(g.in0 + ((st - g.left0) / pps) * s.speed, 0, s.out - MIN * s.speed);
      const w = len(s) * pps;
      g.el.style.left = g.left0 + ((s.in - g.in0) / s.speed) * pps + "px"; g.el.style.width = w + "px";
      g.el.querySelector(".tiles").innerHTML = tilesFor(s, w);
      g.el.querySelector(".badge").textContent = len(s).toFixed(1) + "s";
      seekTo(s.in);
    }
  }
  function endTrim() {
    const g = gesture, s = g.s;
    let x = tnow * pps;
    // closing the gap pulls everything before the clip right, so the trimmed clip stays where it is on screen
    if (g.edge === "l") x = sc.scrollLeft - ((s.in - g.in0) / s.speed) * pps;
    gesture = null; commit(g.before);
    tnow = clamp(x / pps, 0, total()); render(); seekVideo();
  }

  /* long-press a clip: every clip shrinks to a tile and the held one follows the finger; the others slide aside */
  function startReorder(i, cx, pid) {
    pause(); buzz(12);
    const r = tlEl.getBoundingClientRect(), B = desk.matches ? 64 : 54, GAP = 6;
    rl.innerHTML = "";
    const blocks = segs.map((s, k) => {
      const d = document.createElement("div"); d.className = "rb";
      d.style.cssText = frameStyle(s.in + (s.out - s.in) / 2, B, geo().th);
      d.style.left = pad + startOf(k) * pps - sc.scrollLeft + "px"; d.style.width = Math.max(4, len(s) * pps) + "px";
      rl.appendChild(d); return d;
    });
    rl.hidden = false; lane.style.visibility = "hidden"; void rl.offsetWidth;
    const x = cx - r.left, step = B + GAP;
    gesture = { type: "reorder", pid, x: cx, active: true, i, id: segs[i].id, blocks, B, step, target: i, order: segs.map((_, k) => k),
      origin: x - i * step - B / 2, before: snap(),
      scroll(d) {
        const n = segs.length, w = tlEl.clientWidth; if (n * step < w - 96) return;
        this.origin = clamp(this.origin - d, w - 48 - n * step, 48); this.move(this.x);
      },
      move: moveReorder, end: endReorder };
    blocks.forEach((d) => (d.style.width = B + "px")); blocks[i].classList.add("lift");
    moveReorder(cx); edgeTick();
  }
  function moveReorder(cx) {
    const g = gesture, x = cx - tlEl.getBoundingClientRect().left, n = segs.length;
    const tgt = clamp(Math.round((x - g.B / 2 - g.origin) / g.step), 0, n - 1);
    if (tgt !== g.target) { g.target = tgt; buzz(6); }
    const order = [...Array(n).keys()].filter((k) => k !== g.i); order.splice(tgt, 0, g.i); g.order = order;
    order.forEach((k, slot) => { if (k !== g.i) g.blocks[k].style.left = g.origin + slot * g.step + "px"; });
    g.blocks[g.i].style.left = x - g.B / 2 + "px";
  }
  function endReorder() {
    const g = gesture, old = segs;
    if (g.order.some((k, slot) => k !== slot)) { segs = g.order.map((k) => old[k]); commit(g.before); toast(t("جابه‌جا شد", "Moved")); }
    const ni = segIdx(g.id); tnow = startOf(ni) + Math.min(len(segs[ni]) / 2, 0.5); sel = { k: "seg", id: g.id };
    // grow the tiles back into the real clips before handing the timeline back
    segs.forEach((s, k) => { const d = g.blocks[old.indexOf(s)]; d.classList.remove("lift"); d.style.left = pad + startOf(k) * pps - tnow * pps + "px"; d.style.width = len(s) * pps + "px"; });
    gesture = { type: "settle" };
    setTimeout(() => { if (dead) return; rl.hidden = true; rl.innerHTML = ""; lane.style.visibility = ""; gesture = null; render(); seekVideo(); }, 190);
  }

  /* overlay clip: long-press to move it in time, edges to trim */
  function startOvMove(id, cx, pid) {
    pause(); buzz(10);
    const o = ovs.find((x) => x.id === id), el = olane.querySelector(`.oclip[data-id="${id}"]`);
    sel = { k: "ov", id }; bar = "overlay";
    olane.querySelectorAll(".oclip.sel").forEach((x) => x.classList.remove("sel")); el.classList.add("sel");
    gesture = { type: "ovmove", pid, x: cx, active: true, o, el, s0: o.start, x0: laneX(cx), before: snap(),
      scroll(d) { setScroll(sc.scrollLeft + d); this.move(this.x); },
      move(c) {
        const b = boundaries(), w = this.o.len * pps;
        let x = this.s0 * pps + laneX(c) - this.x0;
        const sx = snapX(x, b); if (sx !== x) x = sx; else { const ex = snapX(x + w, b); x = ex - w; }
        this.o.start = Math.max(0, x / pps); this.el.style.left = this.o.start * pps + "px"; showOvs();
      },
      end() { gesture = null; commit(this.before); render(); } };
    edgeTick();
  }
  function startOvTrim(e, h) {
    pause();
    const el = h.closest(".oclip"), o = ovs.find((x) => x.id === +el.dataset.id);
    gesture = { type: "ovtrim", pid: e.pointerId, x: e.clientX, active: true, o, el, edge: h.dataset.h, s0: o.start, l0: o.len, x0: laneX(e.clientX), before: snap(),
      scroll(d) { setScroll(sc.scrollLeft + d); this.move(this.x); },
      move(c) {
        const dx = laneX(c) - this.x0, b = boundaries();
        if (this.edge === "r") { const end = snapX((this.s0 + this.l0) * pps + dx, b); this.o.len = Math.max(OVMIN, end / pps - this.s0); }
        else { const st = snapX(this.s0 * pps + dx, b); this.o.start = clamp(st / pps, 0, this.s0 + this.l0 - OVMIN); this.o.len = this.s0 + this.l0 - this.o.start; }
        this.el.style.left = this.o.start * pps + "px"; this.el.style.width = this.o.len * pps + "px";
        this.el.querySelector(".badge").textContent = this.o.len.toFixed(1) + "s"; showOvs();
      },
      end() { gesture = null; commit(this.before); render(); } };
    edgeTick();
  }

  /* pinch / ctrl+wheel zoom keep the moment under the playhead in place */
  let pinch = null, zoomRAF = 0;
  function zoom(p) { pps = clamp(p, 0.3, 400); if (!zoomRAF) zoomRAF = requestAnimationFrame(() => { zoomRAF = 0; render(); }); }
  const tdist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  tlEl.addEventListener("touchstart", (e) => { if (e.touches.length === 2 && !gesture) pinch = { d: tdist(e), p: pps }; }, { passive: true });
  tlEl.addEventListener("touchmove", (e) => { if (!pinch || e.touches.length !== 2) return; e.preventDefault(); zoom((pinch.p * tdist(e)) / pinch.d); }, { passive: false });
  tlEl.addEventListener("touchend", (e) => { if (e.touches.length < 2) pinch = null; });
  // iPhone Safari zooms the whole page on a pinch unless its own gesture event is stopped too
  tlEl.addEventListener("gesturestart", (e) => e.preventDefault());
  tlEl.addEventListener("gesturechange", (e) => e.preventDefault());
  // the same zoom from buttons (Hamed, Nov 10 2026: "zoom in and out the timeline to edit easier"):
  // the gestures alone were never found
  $("zin").onclick = () => zoom(pps * 1.5);
  $("zout").onclick = () => zoom(pps / 1.5);
  $("zfit").onclick = () => { const T = total(); if (T > 0) zoom((sc.clientWidth * 0.46) / T); }; // the playhead sits mid-screen: the whole video fits in the half after it
  tlEl.addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(pps * (e.deltaY < 0 ? 1.12 : 0.89)); return; }
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); sc.scrollLeft += e.deltaY; } // a plain mouse wheel scrubs
  }, { passive: false });

  /* ---------- overlay on the preview: drag to move, corner to resize, two fingers to pinch ---------- */
  let ovG = null; const fingers = new Map();
  const fdist = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  stage.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".ox")) { e.preventDefault(); delOv(); return; }
    const d = e.target.closest(".ov");
    if (!d) { if (selOv()) { sel = null; render(); } return; }
    e.preventDefault(); pause();
    const id = +d.dataset.id, o = ovs.find((x) => x.id === id);
    if (!isSel("ov", id)) { sel = { k: "ov", id }; bar = "overlay"; panelOpen = null; render(); }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const fr = frame.getBoundingClientRect(), cx = fr.left + o.x * frameW, cy = fr.top + o.y * frameH;
    if (!ovG) ovG = { o, before: snap(), x0: o.x, y0: o.y, w0: o.w, px: e.clientX, py: e.clientY, cx, cy,
      mode: e.target.closest(".osc") ? "scale" : "move", r0: Math.hypot(e.clientX - cx, e.clientY - cy) || 1 };
    if (fingers.size === 2) { ovG.mode = "pinch"; ovG.d0 = fdist(); ovG.w0 = o.w; }
  });
  on(window, "pointermove", (e) => {
    if (!ovG || !fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = ovG, o = g.o;
    if (g.mode === "move") {
      let x = g.x0 + (e.clientX - g.px) / frameW, y = g.y0 + (e.clientY - g.py) / frameH;
      const sx = Math.abs(x - 0.5) * frameW < SNAP, sy = Math.abs(y - 0.5) * frameH < SNAP;
      if (sx) x = 0.5;
      if (sy) y = 0.5;
      $("gv").classList.toggle("on", sx); $("gh").classList.toggle("on", sy);
      o.x = x; o.y = y;
    } else if (g.mode === "scale") o.w = clamp((g.w0 * Math.hypot(e.clientX - g.cx, e.clientY - g.cy)) / g.r0, 0.05, 2);
    else if (fingers.size === 2) o.w = clamp((g.w0 * fdist()) / g.d0, 0.05, 2);
    placeOv(o);
  });
  function ovUp(e) {
    if (!fingers.delete(e.pointerId) || fingers.size) return;
    $("gv").classList.remove("on"); $("gh").classList.remove("on");
    if (ovG) { commit(ovG.before); ovG = null; renderPanel(); }
  }
  on(window, "pointerup", ovUp); on(window, "pointercancel", ovUp);

  /* ---------- playback across the kept pieces, each at its own speed ---------- */
  let seekWant = null;
  function seekTo(x) { if (v.seeking) seekWant = x; else v.currentTime = x; } // never queue more than one seek: scrubbing stays smooth
  v.addEventListener("seeked", () => { if (seekWant !== null) { const x = seekWant; seekWant = null; v.currentTime = x; } });
  function seekVideo() { const L = locate(tnow); if (L && isFinite(L.src)) seekTo(L.src); }
  function applyRate(s) { v.playbackRate = clamp(s.speed, 0.0625, 16); v.preservesPitch = !s.pitch; }
  function play() {
    if (!segs.length) return;
    if (tnow >= total() - 1 / FPS) tnow = 0;
    const L = locate(tnow); applyRate(L.s); seekWant = null; v.currentTime = L.src;
    v.play().then(() => { playing = true; setPlayIcon(); loop(); }).catch(() => toast(t("دوباره روی پخش بزن", "Tap play again to start")));
  }
  function pause() { if (!playing) return; playing = false; v.pause(); setPlayIcon(); }
  function setPlayIcon() { $("playPath").setAttribute("d", playing ? "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" : "M7 4.5v15l13-7.5z"); $("play").setAttribute("aria-label", playing ? t("توقف", "Pause") : t("پخش", "Play")); }
  function loop() {
    if (!playing || dead) return;
    const L = locate(tnow);
    if (L) {
      const ct = v.currentTime;
      if (ct >= L.s.out - 0.03 || ct < L.s.in - 0.25) {
        if (L.i + 1 < segs.length) { const n = segs[L.i + 1]; applyRate(n); v.currentTime = n.in; tnow = startOf(L.i + 1); }
        else { pause(); tnow = total(); }
      } else if (ct >= L.s.in - 0.05) tnow = startOf(L.i) + Math.max(0, ct - L.s.in) / L.s.speed;
      setScroll(tnow * pps); updateTC();
    }
    requestAnimationFrame(loop);
  }
  $("play").onclick = () => (playing ? pause() : play());
  v.addEventListener("ended", pause);
  function stepFrame(n) { pause(); tnow = clamp(tnow + n / FPS, 0, total()); setScroll(tnow * pps); updateTC(); seekVideo(); }
  $("prevf").onclick = () => stepFrame(-1); $("nextf").onclick = () => stepFrame(1);

  /* ---------- keyboard (desktop) ---------- */
  on(window, "keydown", (e) => {
    if (e.target.closest && e.target.closest("input,textarea") && e.target.type !== "range") return;
    if (!$("sheet").hidden) { if (e.key === "Escape" && !saving) $("sheet").hidden = true; return; }
    const mod = e.metaKey || e.ctrlKey, k = e.key;
    if (mod && (k === "z" || k === "Z")) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === "y") { e.preventDefault(); redo(); return; }
    if (mod) return;
    if (e.target.type === "range" && (k === "ArrowLeft" || k === "ArrowRight")) return;
    if (k === " ") { e.preventDefault(); playing ? pause() : play(); }
    else if (k === "s" || k === "S") { selOv() ? splitOv() : split(); }
    else if (k === "Delete" || k === "Backspace") { e.preventDefault(); selOv() ? delOv() : del(); }
    else if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); stepFrame((k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? FPS : 1)); }
    else if (k === "+" || k === "=") zoom(pps * 1.25);
    else if (k === "-") zoom(pps / 1.25);
    else if (k === "Escape") { panelOpen = null; select(null); }
  });

  /* ---------- the cut list, and making the version from it ---------- */
  // what the edit is, without the editor's own ids: a reopened or reset edit equal to the cut is no change
  const editKey = () => JSON.stringify({ s: segs.map(({ id, ...x }) => x), o: ovs.map(({ id, ...x }) => x), t: subEdits });
  const changed = () => baseSnap !== null && editKey() !== baseSnap;
  function cutList() {
    return {
      ...(ORIGINAL ? { basis: "source" } : {}),
      pieces: segs.map((s) => ({ in: +s.in.toFixed(3), out: +s.out.toFixed(3), speed: s.speed, ...voiceOf(s) })),
      overlays: ovs.map((o) => ({ image: imgs[o.img], name: o.name, start: +o.start.toFixed(3), end: +(o.start + o.len).toFixed(3), x: +o.x.toFixed(4), y: +o.y.toFixed(4), width: +o.w.toFixed(4) })),
      // typed subtitle lines, timed in the original's seconds (src_s) so the next version places them itself
      subtitles: subLines.filter((l) => subEdits[l.n] !== undefined && l.src_s !== null).map((l) => ({ before: l.text, text: subEdits[l.n], src_s: l.src_s })),
    };
  }
  function showList(making) {
    pause();
    const rows = segs.map((s, i) => `<tr><td>${i + 1}</td><td>${exact(s.in)}</td><td>${exact(s.out)}</td><td>${fmtX(s.speed)}</td><td>${len(s).toFixed(2)} s</td></tr>`).join("");
    const orows = ovs.map((o, i) => `<tr><td>${i + 1}</td><td>${exact(o.start)}</td><td>${exact(o.start + o.len)}</td><td>${Math.round(o.w * 100)}%</td><td>${Math.round(o.x * 100)}%, ${Math.round(o.y * 100)}%</td></tr>`).join("");
    const removed = dur - segs.reduce((a, s) => a + s.out - s.in, 0);
    const v2 = (opts.version || 0) + 1;
    const sh = $("sheet");
    sh.innerHTML = `<div class="card" role="dialog" aria-label="${t("لیست برش", "Cut list")}"><h2>${making ? t(`ساخت نسخهٔ ${v2}`, `Make version ${v2}`) : t("لیست برش", "Cut list")}</h2>`
      + `<p>${t(`${segs.length} تکه، ${mmss(total())}؛ ${Math.max(0, removed).toFixed(1)} ثانیه از ${ORIGINAL ? "فیلم اصلی" : "این نسخه"} حذف شده.`, `${segs.length} piece${segs.length > 1 ? "s" : ""}, ${mmss(total())} long; ${Math.max(0, removed).toFixed(1)} s of ${ORIGINAL ? "the original footage" : "this version"} left out.`)} `
      + `${t("ورکر فایل با کیفیت کامل رو از فیلم اصلی می‌سازه، نه از این پیش‌نمایش، و نسخهٔ جدید برای بازبینی میاد.", "The worker renders the full-quality file from the original footage, not from this preview, and the new version comes back for review.")}</p>`
      + `<table><tr><th>#</th><th>${t("از", "From")}</th><th>${t("تا", "To")}</th><th>${t("سرعت", "Speed")}</th><th>${t("مدت", "Length")}</th></tr>${rows}</table>`
      + (ovs.length ? `<h4>${t("تصویرها", "Overlays")}</h4><table><tr><th>#</th><th>${t("از", "From")}</th><th>${t("تا", "To")}</th><th>${t("اندازه", "Size")}</th><th>${t("مرکز", "Centre")}</th></tr>${orows}</table>` : "")
      + (changed() ? `<p><button class="pill ghost" id="he-sReset">${t("برگشت به برش اتوماتیک (پاک کردن ویرایش من)", "Back to the automatic cut (clear my edit)")}</button></p>` : "")
      + `<div class="row"><button class="pill ghost" id="he-sClose">${making ? t("ادامهٔ ویرایش", "Keep editing") : t("بستن", "Close")}</button>`
      // an approver's «Make and approve» (Hamed, Dec 23 2026): the new version is approved the moment it is made
      + (making && opts.canApprove ? `<button class="pill ghost" id="he-sMake"${changed() ? "" : " disabled"}>${t(`فقط ساخت نسخهٔ ${v2}`, `Only make version ${v2}`)}</button>`
        + `<button class="pill primary" id="he-sApprove"${changed() ? "" : " disabled"}>${t(`ساخت و تأیید نسخهٔ ${v2}`, `Make and approve version ${v2}`)}</button>`
        : making ? `<button class="pill primary" id="he-sMake"${changed() ? "" : " disabled"}>${t(`ساخت نسخهٔ ${v2}`, `Make version ${v2}`)}</button>` : "") + `</div>`
      + (making && opts.canApprove && changed() ? `<p style="margin-top:12px">${t("«ساخت و تأیید» یعنی این برش رو همین‌جا قبول داری: نسخه ساخته می‌شه و همون لحظه تأیید می‌شه و فایل با کیفیت کامل خودش می‌ره توی Drive، بدون دوباره زدن «تأیید». اگه بعداً خواستی، «برگشت به ادیت» همیشه هست.", "«Make and approve» means you accept this cut here: the version is made, approved the moment it is ready, and its full-quality file goes to Drive by itself, with no second Approve. «Back to editing» is always there if you change your mind.")}</p>` : "")
      + (making && !changed() ? `<p style="margin-top:12px">${t("هنوز چیزی عوض نشده.", "Nothing has changed yet.")}</p>` : "") + `</div>`;
    sh.hidden = false;
    $("sClose").onclick = () => { if (!saving) sh.hidden = true; };
    const rs = $("sReset");
    if (rs) rs.onclick = () => {
      if (!confirm(t("ویرایش دستی پاک بشه و برش اتوماتیک برگرده؟ با «برگرداندن» برمی‌گرده.", "Clear your edit and go back to the automatic cut? Undo brings it back."))) return;
      const b = snap(); segs = baseSegs.map((x) => ({ ...x, id: nextId++ })); ovs = []; sel = null; tnow = 0; commit(b); sh.hidden = true; render(); seekVideo();
    };
    sh.onclick = (e) => { if (e.target === sh && !saving) sh.hidden = true; };
    const send = (btn, approve) => async () => {
      const label = btn.textContent, other = btn.id === "he-sMake" ? $("sApprove") : $("sMake");
      saving = true; btn.disabled = true; if (other) other.disabled = true; btn.textContent = t("در حال فرستادن…", "Sending…");
      try { clearTimeout(saveTimer); saveTimer = 0; await opts.onSave(cutList(), { approve }); past = []; baseSnap = editKey(); }
      catch (err) { saving = false; btn.disabled = false; if (other) other.disabled = false; btn.textContent = label; toast(err.message || String(err)); }
    };
    const mk = $("sMake"), ap = $("sApprove");
    if (mk) mk.onclick = send(mk, false);
    if (ap) ap.onclick = send(ap, true);
  }
  $("list").onclick = () => showList(false);
  $("done").onclick = () => showList(true);
  // leaving keeps the edit: the last change is saved first; only a save that keeps failing asks
  $("close").onclick = async () => {
    if (saveTimer || doSave.busy) { await doSave(); }
    if (saveState === "error" && !confirm(t("آخرین تغییرها ذخیره نشد. باز هم خارج می‌شی؟", "The last changes could not be saved. Leave anyway?"))) return;
    opts.onClose();
  };
  on(window, "beforeunload", (e) => { if (unsaved() && !saving) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------- the version's preview and its filmstrip ---------- */
  // the server's filmstrip; false when it could not be had (then the frames are drawn here)
  async function loadStrip() {
    if (!opts.strip) return false;
    try {
      const r = await fetch(opts.strip + "&meta=1", { credentials: "same-origin" });
      const m = await r.json();
      if (!r.ok || !m.count) return false;
      const url = opts.strip;
      await new Promise((ok, bad) => { const im = new Image(); im.onload = ok; im.onerror = bad; im.src = url; });
      if (dead) return true;
      host.querySelector(".he").style.setProperty("--he-strip", `url("${url}")`);
      strip = m;
      if (!gesture) render();
      return true;
    } catch (e) { return false; }
  }
  let thumbJob = 0;
  async function makeThumbs(url) {
    const job = ++thumbJob, tv = document.createElement("video");
    tv.muted = true; tv.playsInline = true; tv.preload = "auto"; tv.src = url;
    await new Promise((r) => { tv.onloadeddata = r; tv.onerror = r; setTimeout(r, 8000); });
    thumbStep = Math.max(0.5, dur / 160);
    const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = 72; c.height = 128;
    for (let k = 0; k * thumbStep <= dur; k++) {
      if (job !== thumbJob || dead) break;
      await new Promise((r) => { const done = () => { tv.onseeked = null; r(); }; tv.onseeked = done; tv.currentTime = Math.min(k * thumbStep + 0.05, dur - 0.05); setTimeout(done, 1500); });
      const vw = tv.videoWidth || 9, vh = tv.videoHeight || 16, s = Math.max(c.width / vw, c.height / vh);
      g.drawImage(tv, (c.width - vw * s) / 2, (c.height - vh * s) / 2, vw * s, vh * s);
      try { thumbs[k] = c.toDataURL("image/jpeg", 0.6); } catch (e) { break; }
      if (k % 12 === 11 && !gesture) render();
    }
    tv.removeAttribute("src"); tv.load();
    if (!gesture && !dead) render();
  }
  v.addEventListener("loadedmetadata", () => {
    if (dur) return;
    dur = v.duration;
    const start = (opts.initial || [])
      .map((p) => ({ in: clamp(+p.in, 0, dur), out: clamp(+p.out, 0, dur), speed: clamp(+p.speed || 1, 0.1, 100) }))
      .filter((p) => p.out - p.in >= MIN);
    segs = start.length ? start.map((p) => ({ id: nextId++, ...p, ...voiceOf({}) })) : [{ id: nextId++, in: 0, out: dur, speed: 1, ...voiceOf({}) }];
    baseSegs = segs.map((x) => ({ ...x })); baseSnap = editKey();
    tnow = 0; pps = clamp((sc.clientWidth * (desk.matches ? 1.5 : 3)) / total(), 4, 60);
    $("empty").hidden = true; render(); v.currentTime = segs[0].in + 0.01;
    loadStrip().then((ok) => { if (!ok && !dead) makeThumbs(opts.src); });
    if (opts.draft) openDraft(opts.draft).catch(() => {});
  });
  v.addEventListener("error", () => { if (!dur) $("empty").textContent = (ORIGINAL ? t("فیلم اصلی باز نشد. صفحه رو دوباره باز کن.", "The original footage did not open. Reload the page.") : t("پیش‌نمایش این نسخه باز نشد. صفحه رو دوباره باز کن.", "This version's preview did not open. Reload the page.")); });
  const ro = new ResizeObserver(() => { if (!gesture && dur) render(); });
  ro.observe(stage);
  on(desk, "change", () => { panelOpen = null; render(); });
  v.src = opts.src;

  return function destroy() {
    dead = true; thumbJob++;
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {}
    ro.disconnect(); offs.forEach((f) => f());
    host.innerHTML = "";
  };
}

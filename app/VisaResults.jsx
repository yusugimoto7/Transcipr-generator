"use client";

// Studio → خبر ویزا: up to ten pictures of a client's approval letter and application timeline,
// plus the team's notes, become a visa-result case, listed like a topic. Opened, it holds the
// story tools: the boxes on each picture (lib/visa-news/scan.js) to check, a note per picture and
// per story to correct them, the story text, the design, and the stories. While it is worked on the
// case is held in the server's memory (lib/visa-news/pending.js), so leaving or closing the page
// does not stop or lose it; once its stories are made it is saved for the team with the covered
// pictures only (lib/visa-news/cases.js).

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarPlus, CircleDashed, Download, EyeOff, ImagePlus, Loader2, Megaphone, PencilRuler, ScanSearch, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/input";
import { Card } from "../components/ui/card";
import VisaDesigner, { defaultManual } from "./VisaDesigner";
import { L, uiDir, isFa } from "../lib/i18n";
import { keepOnDevice, dropFromDevice, fromDevice, deviceCases, restoreToServer, ensureHeld, keepDraft, draftOnDevice, sendEdit, sendSavedEdit } from "./visa-device";

const MAX = 10;
const FA = "'Vazirmatn', sans-serif";
// Labels are [fa, en] pairs, read with L() when drawn.
const MARKS = [["marker", ["هایلایت زرد", "Yellow highlight"]], ["circle", ["دایره قرمز", "Red circle"]], ["underline", ["خط زیر قرمز", "Red underline"]]];
const BACKS = [["light", ["روشن", "Light"], "#f1eaf7"], ["dark", ["سرمه‌ای", "Navy"], "#1d2b45"], ["brand", ["سبز سوگیموتو", "Sugimoto green"], "#32515d"]];

function shrink(file) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Large enough for the numbers on a letter to be read, small enough to send ten.
        const k = Math.min(1, 2000 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const g = c.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve({ name: file.name || "picture", data: c.toDataURL("image/jpeg", 0.9) });
      };
      img.onerror = () => resolve(null);
      img.src = r.result;
    };
    r.onerror = () => resolve(null);
    r.readAsDataURL(file);
  });
}

async function runJob(kind, body, onProgress) {
  const res = await fetch("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, topic: { title_fa: `visa-results-${Date.now()}` }, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.job) throw new Error(data.error || L("شروع نشد", "could not start"));
  const id = data.job.id;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const j = await fetch("/api/jobs?ids=" + id, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!j) continue;
    if ((j.missing || []).includes(id)) throw new Error(L("سرور دوباره راه‌اندازی شد؛ دوباره امتحان کن", "the server restarted; try again"));
    const job = (j.jobs || [])[0];
    if (!job) continue;
    if (job.status === "error") throw new Error(job.error || L("ناموفق بود", "failed"));
    if (job.status === "done") return job.result;
    onProgress(job.result);
  }
}

function Picture({ image, scan, tool, mark = "marker", onToggle, onAdd }) {
  const ref = useRef(null);
  const [drag, setDrag] = useState(null);
  const W = scan.width || 1;
  const H = scan.height || 1;
  const pct = (b) => ({ left: `${(b.x / W) * 100}%`, top: `${(b.y / H) * 100}%`, width: `${(b.w / W) * 100}%`, height: `${(b.h / H) * 100}%` });
  const at = (e) => {
    const r = ref.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const box = drag && { x: Math.min(drag.a.x, drag.b.x), y: Math.min(drag.a.y, drag.b.y), w: Math.abs(drag.b.x - drag.a.x), h: Math.abs(drag.b.y - drag.a.y) };
  return (
    <div
      ref={ref}
      style={{ position: "relative", width: "100%", touchAction: tool ? "none" : "auto", cursor: tool ? "crosshair" : "default", userSelect: "none" }}
      onPointerDown={(e) => {
        if (!tool) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = at(e);
        setDrag({ a: p, b: p });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, b: at(e) })}
      onPointerUp={() => {
        if (drag && box.w > 6 && box.h > 6) onAdd({ ...box, kind: tool });
        setDrag(null);
      }}
    >
      <img src={image.data} alt="" draggable={false} style={{ display: "block", width: "100%", borderRadius: 8 }} />
      {scan.boxes.filter((b) => b.kind !== "keep").map((b) => (
        <button
          key={b.id}
          type="button"
          title={(b.on ? L("بزن تا برداشته بشه: ", "Tap to uncover: ") : L("بزن تا دوباره پوشونده بشه: ", "Tap to cover again: ")) + (b.label || "")}
          onClick={(e) => {
            e.stopPropagation();
            if (!tool) onToggle(b.id);
          }}
          style={{
            position: "absolute", ...pct(b), padding: 0, cursor: tool ? "crosshair" : "pointer",
            ...(b.kind === "hide"
              ? b.on ? { background: "#111", border: "none", borderRadius: 4 } : { background: "rgba(225,29,46,0.08)", border: "2px dashed #e11d2e", borderRadius: 4 }
              : !b.on ? { background: "transparent", border: "2px dashed #9ca3af", borderRadius: 4 }
              : mark === "marker" ? { background: "rgba(255,225,77,0.5)", border: "none", borderRadius: 4 }
              : mark === "underline" ? { background: "transparent", border: "none", borderBottom: "3px solid #e11d2e", borderRadius: 0 }
              : { background: "transparent", border: "3px solid #e11d2e", borderRadius: "50%", transform: "scale(1.15, 1.6)" }),
          }}
        />
      ))}
      {box && <div style={{ position: "absolute", ...pct(box), border: `2px solid ${tool === "hide" ? "#111" : "#e11d2e"}`, background: tool === "hide" ? "rgba(17,17,17,0.5)" : "transparent", borderRadius: tool === "hide" ? 4 : "50%" }} />}
    </div>
  );
}

// A case as the page needs it, whatever was kept of it (Nov 23 2026: a case with no `groups`, put back
// from a device copy made while it was still being read, crashed the whole page when it was opened):
// every picture belongs to a story, and the text, kinds and look are there even when empty.
function normalCase(c) {
  const images = Array.isArray(c.images) ? c.images.filter(Boolean) : [];
  const g = Array.isArray(c.groups) ? c.groups : [];
  // Stories are numbered from 0, so 0 is a story like any other (Nov 23 2026: it was read as "no story"
  // and turned into 1, the text stayed under 0, and every story came out with no text).
  const groups = images.map((_, i) => (Number.isInteger(Number(g[i])) && g[i] != null && g[i] !== "" ? Number(g[i]) : 0));
  const texts = { ...(c.texts && typeof c.texts === "object" ? c.texts : {}) };
  // A case hurt by that: its lines sit under a number no story has; they go back to the story without any.
  const has = (k) => String(texts[k] || "").trim();
  const used = [...new Set(groups)].sort((a, b) => a - b);
  const lost = Object.keys(texts).filter((k) => has(k) && !used.includes(Number(k))).sort((a, b) => a - b);
  for (const n of used) if (!has(n) && lost.length) texts[n] = texts[lost.shift()];
  return {
    ...c,
    images,
    groups,
    texts,
    kinds: Array.isArray(c.kinds) ? c.kinds : [],
    scans: Array.isArray(c.scans) ? images.map((_, i) => c.scans[i] || { boxes: [] }).map((s) => ({ ...s, boxes: Array.isArray(s.boxes) ? s.boxes : [] })) : c.scans || null,
    opts: { ...OPTS, ...(c.opts || {}), layout: { ...LAYOUT, ...((c.opts || {}).layout || {}) } },
  };
}

const newId = () => "vc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const LAYOUT = { big: "letter", first: "letter", text: "over", size: "normal" };
const OPTS = { mark: "marker", background: "light", watermark: true, layout: LAYOUT };
const LAYOUT_CHOICES = [
  ["big", ["عکس بزرگ‌تر", "Bigger picture"], [["letter", ["نامه", "Letter"]], ["timeline", ["تایم‌لاین", "Timeline"]], ["none", ["هم‌اندازه", "Same size"]]]],
  ["first", ["بالا", "On top"], [["letter", ["نامه", "Letter"]], ["timeline", ["تایم‌لاین", "Timeline"]]]],
  ["text", ["جای متن", "Text position"], [["over", ["روی نامه", "Over the letter"]], ["below", ["زیر عکس‌ها", "Below the pictures"]]]],
  ["size", ["اندازه متن", "Text size"], [["small", ["کوچک", "Small"]], ["normal", ["معمولی", "Normal"]], ["large", ["بزرگ", "Large"]]]],
];

// The heading a case is listed under: «خبر ویزا · <title and first name>».
function caseName(c) {
  const nums = [...new Set(c.groups || [])].sort((a, b) => a - b);
  const first = String(((c.texts || {})[nums[0]] || "")).split("\n")[0].trim();
  return first && !/^⬅️/.test(first) ? first : c.title || "مشتری";
}
// The same name for the screen: a case with no name yet is "Client" in English.
function shownName(c) {
  const n = caseName(c);
  return n === "مشتری" ? L("مشتری", "Client") : n;
}

function when(ms) {
  try {
    return new Date(ms).toLocaleDateString(isFa() ? "fa-IR" : "en-US", { month: "long", day: "numeric" });
  } catch {
    return "";
  }
}

// One client's visa result, opened like a topic: pictures (with the boxes to check when they were
// just uploaded), the story text, the design, making the stories, and what was made.
function VisaCase({ c, C, update, onBack, onArchive, learn }) {
  const [tool, setTool] = useState(null);
  const [notes, setNotes] = useState({}); // picture index -> the team's note
  const [learnOn, setLearnOn] = useState({}); // picture index (or "story") -> learn from it
  const [fixing, setFixing] = useState({}); // picture index -> being read again
  const [storyNote, setStoryNote] = useState("");
  const [restyling, setRestyling] = useState(false);
  const [designing, setDesigning] = useState(false);
  const [designN, setDesignN] = useState(null); // the story being drawn by hand
  const [dims, setDims] = useState({}); // picture index -> { W, H } of a saved (covered) picture
  // A saved picture's size is read from the picture itself (its reading is gone).
  useEffect(() => {
    (c.images || []).forEach((im, i) => {
      if (!im.url || dims[i]) return;
      const img = new Image();
      img.onload = () => setDims((d) => ({ ...d, [i]: { W: img.naturalWidth, H: img.naturalHeight } }));
      img.src = im.url;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.images]);
  const storyLines = (n) => String((c.texts || {})[n] || "").split("\n").map((l) => l.trim()).filter((l) => l && !/[:：]\s*(…|\.\.\.)?\s*$/.test(l) && !/^(…|\.\.\.)$/.test(l));
  // The story's pictures as the designer shows them: the original with its covered parts blacked,
  // or the covered picture of a saved case.
  const designPics = (n) =>
    c.groups
      .map((g, i) => (g === n ? i : -1))
      .filter((i) => i >= 0)
      .map((i) => {
        const im = c.images[i];
        const sc = c.scans && c.scans[i];
        const size = sc && sc.width ? { W: sc.width, H: sc.height } : dims[i] || { W: 1000, H: 1300 };
        return { src: im.data || im.url, ...size, hides: sc ? (sc.boxes || []).filter((b) => b.kind === "hide" && b.on) : [] };
      });
  // Where a story's hand-drawn layout starts: what was last drawn, else the automatic shape.
  const manualOf = (n) => {
    const kept = ((c.opts.layout || {}).manual || {})[n];
    if (kept) return kept;
    const idx = c.groups.map((g, i) => (g === n ? i : -1)).filter((i) => i >= 0);
    const drawn = (c.stories || []).find((st) => st.plan && JSON.stringify(st.images) === JSON.stringify(idx));
    if (drawn && drawn.plan) return { place: drawn.plan.place, text: drawn.plan.text || defaultManual(designPics(n)).text };
    return null;
  };
  const setManual = (n, m) => update((x) => ({ opts: { ...x.opts, layout: { ...LAYOUT, ...(x.opts.layout || {}), manual: { ...((x.opts.layout || {}).manual || {}), [n]: m } } } }));
  const clearManual = (n) =>
    update((x) => {
      const manual = { ...((x.opts.layout || {}).manual || {}) };
      delete manual[n];
      return { opts: { ...x.opts, layout: { ...LAYOUT, ...(x.opts.layout || {}), manual } } };
    });
  const Learn = (learn && learn.Toggle) || (() => null);
  const teachFrom = (note, context) => learn && learn.teach && learn.teach({ topic: { title_fa: "خبر ویزا · " + caseName(c) }, scope: "visa", note, context });
  const topRef = useRef(null);
  // Opened from further down the list: the case starts at its own top, like a topic page.
  useEffect(() => {
    if (topRef.current) topRef.current.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [c.id]);
  const fresh = (c.images || []).some((im) => im.data);
  const nums = [...new Set(c.groups || [])].sort((a, b) => a - b);
  const tooMany = nums.some((n) => c.groups.filter((g) => g === n).length > 2);
  const hidden = (c.scans || []).reduce((n, s) => n + ((s && s.boxes) || []).filter((b) => b.kind === "hide" && b.on).length, 0);
  const unchecked = (c.scans || []).filter((s) => s && !s.checked && !s.error).length;
  const pill = (on) => ({ padding: "6px 10px", borderRadius: 999, border: `1px solid ${on ? C.orange : C.line}`, background: on ? "rgba(50,81,93,0.10)" : C.surface, color: on ? C.orange : C.text2, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: FA });
  const section = (title, body) => (
    <div style={{ border: `1px solid ${C.line}`, borderRadius: 14, background: C.surface, padding: 12, marginBottom: 12 }}>
      <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}>{title}</div>
      {body}
    </div>
  );
  const setScan = (i, fn) => update((x) => ({ scans: x.scans.map((s, j) => (j === i ? fn(s) : s)) }));
  const toggle = (i, id) => setScan(i, (s) => ({ ...s, boxes: s.boxes.map((b) => (b.id === id ? { ...b, on: !b.on } : b)) }));
  const addBox = (i, b) => setScan(i, (s) => ({ ...s, boxes: [...s.boxes, { ...b, id: Math.max(-1, ...s.boxes.map((x) => x.id)) + 1, on: true, label: "added by hand" }] }));
  const removeImage = (i) => update((x) => ({ images: x.images.filter((_, j) => j !== i), scans: x.scans ? x.scans.filter((_, j) => j !== i) : x.scans, groups: x.groups.filter((_, j) => j !== i), kinds: (x.kinds || []).filter((_, j) => j !== i) }));

  const draw = async (over = {}) => {
    const texts = over.texts || c.texts;
    const opts = over.opts || c.opts;
    update({ busy: true, error: "", progress: "" });
    try {
      await ensureHeld(c); // the server may have restarted since the pictures were read
      const r = await runJob(
        "visa_story",
        {
          // Pictures still held on the server go by reference (no second upload of the originals).
          images: c.images.map((im, i) => (im.data ? { pending: true, boxes: (c.scans && c.scans[i] && c.scans[i].boxes) || [] } : { url: im.url, marks: (c.marks || [])[i] || [] })),
          stories: nums.map((n) => ({ images: c.groups.map((g, i) => (g === n ? i : -1)).filter((i) => i >= 0), text: (texts || {})[n] || "", manual: ((opts.layout || {}).manual || {})[n] || null })),
          ...opts,
          case: { id: c.id, title: caseName({ ...c, texts }), created: c.created, groups: c.groups, texts, kinds: c.kinds },
        },
        (p) => p && update({ progress: L(`${p.done || 0} از ${p.total || nums.length}`, `${p.done || 0} of ${p.total || nums.length}`) })
      );
      // From now on the case is the saved one: covered pictures only, the originals let go.
      // Not saved (the Sheet refused it): the case stays as it was, originals and all, on the server and
      // on this device, and the page says so instead of showing a case that would vanish later.
      if (!r.saved) {
        update({ stories: r.stories || [], error: L("استوری ساخته شد ولی پرونده برای تیم ذخیره نشد. دوباره «ساخت» رو بزن؛ تا اون موقع فقط روی همین دستگاه می‌مونه.", "The stories were made but the case was not saved for the team. Press Make again; until then it is kept on this device only.") });
        return r.stories || [];
      }
      dropFromDevice(c.id);
      update({ stories: r.stories || [], images: (r.covered || []).map((url, i) => (url ? { url } : c.images[i])), marks: r.marks || [], scans: null, checked: false, calendar: "", saved: !!r.saved, status: "saved" });
      return r.stories || [];
    } catch (e) {
      update({ error: String(e.message || e) });
    } finally {
      update({ busy: false, progress: "" });
    }
  };
  // A picture read again with the team's note; its boxes are replaced.
  const fix = async (i) => {
    const note = String(notes[i] || "").trim();
    if (!note) return;
    setFixing((f) => ({ ...f, [i]: true }));
    if (learnOn[i]) teachFrom(note, `picture ${i + 1} of a visa-result case (${(c.scans && c.scans[i] && c.scans[i].kind) || "picture"})`);
    try {
      await ensureHeld(c);
      const r = await runJob("visa_fix", { caseId: c.id, index: i, note }, () => {});
      update((x) => ({ scans: (x.scans || []).map((s, j) => (j === i ? r.scan : s)), checked: false }));
      setNotes((n) => ({ ...n, [i]: "" }));
    } catch (e) {
      update({ error: String(e.message || e) });
    } finally {
      setFixing((f) => ({ ...f, [i]: false }));
    }
  };
  // The finished stories changed by a note: new text and look, then drawn again.
  const restyle = async () => {
    const note = storyNote.trim();
    if (!note) return;
    setRestyling(true);
    if (learnOn.story) teachFrom(note, Object.values(c.texts || {}).join("\n---\n"));
    try {
      const r = await runJob("visa_restyle", { texts: c.texts, note, opts: c.opts }, () => {});
      update({ texts: r.texts, opts: r.opts, notDone: r.not_done || "" });
      setStoryNote("");
      setRestyling(false);
      await draw({ texts: r.texts, opts: r.opts });
    } catch (e) {
      update({ error: String(e.message || e) });
      setRestyling(false);
    }
  };
  const download = async (list) => {
    for (const [k, s] of (Array.isArray(list) ? list : c.stories || []).filter((x) => x.url).entries()) {
      const a = document.createElement("a");
      a.href = "/api/carousel/download?url=" + encodeURIComponent(s.url) + "&name=" + encodeURIComponent(`visa-result-${k + 1}.png`);
      a.download = "";
      document.body.appendChild(a);
      a.click();
      a.remove();
      await new Promise((r) => setTimeout(r, 700));
    }
  };
  const toCalendar = async () => {
    update({ calendar: "…" });
    try {
      const r = await fetch("/api/calendar/visa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ urls: c.stories.filter((s) => s.url).map((s) => s.url), title: caseName(c).replace(/^(سرکار خانم|جناب آقای)\s*/, "") }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || L("ناموفق بود", "failed"));
      update({ calendar: `/calendar?board=${j.card.board_id}&card=${j.card.id}` });
    } catch (e) {
      update({ calendar: "error:" + String(e.message || e) });
    }
  };
  const storySelect = (i) =>
    c.images.length > 1 && (
      <span style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12 }}>
        {L("استوری", "Story")}
        <select
          value={c.groups[i]}
          onChange={(e) => {
            const n = Number(e.target.value);
            update((x) => ({ groups: x.groups.map((g, j) => (j === i ? n : g)), texts: (x.texts || {})[n] != null ? x.texts : { ...x.texts, [n]: x.texts[x.groups[i]] || "" } }));
          }}
          style={{ fontFamily: FA, borderRadius: 8, border: `1px solid ${C.line}`, padding: "3px 6px" }}
        >
          {[...nums, Math.max(-1, ...c.groups) + 1].map((n, k) => (
            <option key={n} value={n}>{k < nums.length ? k + 1 : L("جدید", "New")}</option>
          ))}
        </select>
      </span>
    );

  return (
    <div ref={topRef} style={{ scrollMarginTop: 80 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
        <Button variant="outline" size="sm" onClick={onBack}>
          {isFa() ? <ArrowRight aria-hidden /> : <ArrowLeft aria-hidden />} {L("خبرهای ویزا", "Visa news")}
        </Button>
        {c.saved && onArchive && (
          <Button variant="ghost" size="sm" onClick={() => window.confirm(L("این خبر ویزا از فهرست برداشته بشه؟", "Remove this visa news from the list?")) && onArchive()}>
            <Trash2 aria-hidden /> {L("بایگانی", "Archive")}
          </Button>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 16, marginBottom: 4 }}>
        <Megaphone size={18} aria-hidden /> {L("خبر ویزا", "Visa news")} · {shownName(c)}
      </div>
      <div style={{ fontSize: 12, color: C.text3, marginBottom: 12 }}>
        {when(c.created)} · {L(`${c.images.length} عکس`, `${c.images.length} picture${c.images.length === 1 ? "" : "s"}`)} · {c.saved ? L("ذخیره‌شده برای تیم", "Saved for the team") : L("فقط روی همین صفحه، تا استوری ساخته بشه", "Only on this page until the stories are made")}
      </div>

      {c.reading ? (
        section(L("در حال خواندن عکس‌ها", "Reading the pictures"), <div style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}><Loader2 className="animate-spin" size={16} aria-hidden /> {c.progress || "…"}</div>)
      ) : (
        <>
          {section(
            fresh ? L("عکس‌ها و اطلاعات شخصی", "Pictures and personal details") : L("عکس‌ها", "Pictures"),
            <>
              {fresh && unchecked > 0 && (
                <div style={{ background: "rgba(229,72,77,0.1)", border: "1px solid rgba(229,72,77,0.4)", borderRadius: 10, padding: "8px 10px", fontSize: 12.5, marginBottom: 10, lineHeight: 1.8 }}>
                  ⚠️ {L(`بررسی هوشمند روی ${unchecked} عکس انجام نشد؛ فقط قانون‌های ثابت اجرا شد. نام خانوادگی و آدرس رو خودت با «پوشاندن یک قسمت» بپوشون.`, `The smart check did not run on ${unchecked} picture${unchecked === 1 ? "" : "s"}; only the fixed rules were applied. Cover the family name and address yourself with “Cover a part”.`)}
                </div>
              )}
              {fresh && (
                <div style={{ position: "sticky", top: 64, zIndex: 5, background: C.surface, padding: "6px 0", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", borderBottom: `1px solid ${C.line}`, marginBottom: 10 }}>
                  <button type="button" onClick={() => setTool(tool === "hide" ? null : "hide")} style={pill(tool === "hide")}>
                    <EyeOff size={13} aria-hidden style={{ verticalAlign: -2 }} /> {L("پوشاندن یک قسمت", "Cover a part")}
                  </button>
                  <button type="button" onClick={() => setTool(tool === "date" ? null : "date")} style={pill(tool === "date")}>
                    <CircleDashed size={13} aria-hidden style={{ verticalAlign: -2 }} /> {L("علامت تاریخ", "Mark a date")}
                  </button>
                  <span style={{ fontSize: 11.5, color: C.text3 }}>{tool ? L("روی عکس بکش تا کادر اضافه بشه", "Drag on the picture to add a box") : L("روی هر کادر بزن تا برداشته یا دوباره گذاشته بشه", "Tap a box to remove it or put it back")}</span>
                </div>
              )}
              {!fresh && <div style={{ fontSize: 11.5, color: C.text3, marginBottom: 8 }}>{L("عکس‌ها پوشونده و ذخیره شدن؛ متن و طراحی رو می‌تونی عوض کنی. برای تغییر پوشش، عکس اصلی رو دوباره بذار.", "The pictures are covered and saved; you can still change the text and design. To change what is covered, upload the original picture again.")}</div>}
              {c.images.map((im, i) => {
                const sc = c.scans && c.scans[i];
                const kind = (sc && sc.kind) || (c.kinds || [])[i];
                return (
                  <div key={i} style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: 10, marginBottom: 10, background: C.ground }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
                      <b style={{ fontSize: 13 }}>{L("عکس", "Picture")} {i + 1}{kind === "letter" ? " · " + L("نامه", "Letter") : kind === "timeline" ? " · " + L("تایم‌لاین", "Timeline") : ""}</b>
                      <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                        {storySelect(i)}
                        {fresh && c.images.length > 1 && (
                          <Button variant="ghost" size="sm" onClick={() => removeImage(i)} aria-label={L("حذف عکس", "Remove picture")}>
                            <Trash2 aria-hidden />
                          </Button>
                        )}
                      </span>
                    </div>
                    {sc && sc.error ? (
                      <div style={{ fontSize: 12, color: C.reject, unicodeBidi: "plaintext" }}>⚠️ {sc.error}</div>
                    ) : im.data && sc ? (
                      <Picture image={im} scan={sc} tool={tool} mark={c.opts.mark} onToggle={(id) => toggle(i, id)} onAdd={(b) => addBox(i, b)} />
                    ) : (
                      <img src={im.url} alt={L("عکس ", "Picture ") + (i + 1)} style={{ display: "block", width: "100%", borderRadius: 8 }} />
                    )}
                    {im.data && sc && (
                      <div style={{ marginTop: 8 }}>
                        <Textarea
                          rows={2}
                          value={notes[i] || ""}
                          onChange={(e) => setNotes((n) => ({ ...n, [i]: e.target.value }))}
                          dir={uiDir()}
                          placeholder={L("یادداشت برای این عکس، مثلاً: تاریخ فاینال دسیژن رو هم هایلایت کن، یا شماره پاسپورت پایین صفحه پیدا نیست", "A note for this picture, e.g. highlight the final decision date too, or the passport number at the bottom was missed")}
                          style={{ fontFamily: FA, lineHeight: 1.7, fontSize: 12.5 }}
                        />
                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                          <Button size="sm" variant="outline" className="mt-1.5" disabled={!String(notes[i] || "").trim() || fixing[i]} onClick={() => fix(i)}>
                            {fixing[i] ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />} {fixing[i] ? L("در حال اصلاح…", "Fixing…") : L("اصلاح این عکس", "Fix this picture")}
                          </Button>
                          <Learn on={!!learnOn[i]} setOn={(v) => setLearnOn((l) => ({ ...l, [i]: v }))} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {section(
            L("متن استوری", "Story text"),
            nums.map((n, k) => {
              const inStory = c.groups.map((g, i) => (g === n ? i + 1 : 0)).filter(Boolean);
              return (
                <div key={n} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 4, color: inStory.length > 2 ? C.reject : C.text }}>
                    {nums.length > 1 ? L(`استوری ${k + 1} · `, `Story ${k + 1} · `) : ""}{L(`عکس ${inStory.join(" و ")}`, `Picture${inStory.length > 1 ? "s" : ""} ${inStory.join(" and ")}`)}{inStory.length > 2 ? L(" — هر استوری حداکثر ۲ عکس", " — at most 2 pictures per story") : ""}
                  </div>
                  <Textarea rows={7} value={(c.texts || {})[n] || ""} onChange={(e) => update((x) => ({ texts: { ...x.texts, [n]: e.target.value } }))} dir="rtl" style={{ fontFamily: FA, lineHeight: 1.8 }} />
                  {!storyLines(n).length && <div style={{ fontSize: 12.5, color: C.reject, marginTop: 4 }}>{L("این استوری متن نداره؛ بدون متن ساخته می‌شه. خط‌ها رو همین‌جا بنویس.", "This story has no text and will be made without any. Write its lines here.")}</div>}
                </div>
              );
            })
          )}

          {section(
            L("طراحی استوری", "Story design"),
            <>
              {fresh && (
                <>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>{L("علامت تاریخ‌ها", "Date marks")}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                    {MARKS.map(([k, label]) => (
                      <button key={k} type="button" onClick={() => update((x) => ({ opts: { ...x.opts, mark: k } }))} style={pill(c.opts.mark === k)}>{L(label)}</button>
                    ))}
                  </div>
                </>
              )}
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>{L("پس‌زمینه", "Background")}</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                {BACKS.map(([k, label, color]) => (
                  <button key={k} type="button" onClick={() => update((x) => ({ opts: { ...x.opts, background: k } }))} style={pill(c.opts.background === k)}>
                    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 99, background: color, marginInlineEnd: 5, border: "1px solid rgba(0,0,0,0.15)" }} />
                    {L(label)}
                  </button>
                ))}
              </div>
              <div style={{ marginBottom: 12 }}>
                <Button size="sm" variant={designing ? "default" : "outline"} onClick={() => { setDesigning(!designing); if (designN == null) setDesignN(nums[0]); }}>
                  <PencilRuler aria-hidden /> {designing ? L("بستن طراحی دستی", "Close hand design") : L("طراحی دستی", "Design by hand")}
                </Button>
                {Object.keys((c.opts.layout || {}).manual || {}).length > 0 && !designing && <span style={{ fontSize: 11.5, color: C.text3, marginInlineStart: 8 }}>{L("طرح دستی ذخیره شده؛ با «ساخت» همون کشیده می‌شه.", "The hand design is saved; “Make” draws exactly that.")}</span>}
              </div>
              {designing && (
                <div style={{ marginBottom: 14 }}>
                  {nums.length > 1 && (
                    <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                      {nums.map((n, k) => (
                        <button key={n} type="button" onClick={() => setDesignN(n)} style={pill(designN === n)}>{L("استوری", "Story")} {k + 1}</button>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const n = designN != null && nums.includes(designN) ? designN : nums[0];
                    const pics = designPics(n);
                    if (!pics.length) return null;
                    return (
                      <VisaDesigner
                        key={n + ":" + pics.map((p) => p.W + "x" + p.H).join(",")}
                        pics={pics}
                        lines={storyLines(n)}
                        manual={manualOf(n)}
                        background={c.opts.background}
                        onChange={(m) => setManual(n, m)}
                        onReset={() => clearManual(n)}
                      />
                    );
                  })()}
                  <div style={{ fontSize: 11.5, color: C.text3, marginTop: 6, lineHeight: 1.7 }}>{L("پیش‌نمایشه؛ استوری واقعی با «ساخت» کشیده می‌شه (لوگو خودش جایی می‌شینه که روی تاریخ‌ها و متن نباشه). با طرح دستی، گزینه‌های پایین بی‌اثرن.", "This is a preview; the real story is drawn when you press “Make” (the logo finds a spot off the dates and the text). With a hand design, the options below have no effect.")}</div>
                  {/* The design is finished here, so it is made and saved to the device from here too. */}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                    <Button
                      disabled={(fresh && !c.checked) || c.busy || tooMany || !c.images.length}
                      onClick={async () => {
                        const made = await draw();
                        if (made && made.some((x) => x.url)) download(made);
                      }}
                    >
                      {c.busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
                      {c.busy ? L(`در حال ساخت… ${c.progress || ""}`, `Making… ${c.progress || ""}`) : L("ساخت این طرح و دانلود", "Make this design and download")}
                    </Button>
                    {c.stories && c.stories.some((x) => x.url) && !c.busy && (
                      <Button variant="outline" onClick={() => download()}>
                        <Download aria-hidden /> {L("دانلود آخرین ساخته‌شده", "Download the latest made")}
                      </Button>
                    )}
                  </div>
                  {fresh && !c.checked && <div style={{ fontSize: 11.5, color: C.reject, marginTop: 4 }}>{L("اول پایین صفحه تیک «همهٔ عکس‌ها رو چک کردم» رو بزن.", "First tick “I checked every picture” at the bottom of the page.")}</div>}
                </div>
              )}
              {LAYOUT_CHOICES.map(([key, label, choices]) => (
                <div key={key} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>{L(label)}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {choices.map(([v, l]) => {
                      const on = ({ ...LAYOUT, ...(c.opts.layout || {}) })[key] === v;
                      return (
                        <button key={v} type="button" onClick={() => update((x) => ({ opts: { ...x.opts, layout: { ...LAYOUT, ...(x.opts.layout || {}), [key]: v } } }))} style={pill(on)}>
                          {L(l)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <div style={{ fontSize: 12.5, opacity: 0.75 }}>{L("لوگوی سوگیموتو ویزا روی همهٔ استوری‌ها می‌آید.", "The Sugimoto Visa logo goes on every story.")}</div>
            </>
          )}

          {fresh && (
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5, lineHeight: 1.8, background: "rgba(18,148,94,0.07)", border: "1px solid rgba(18,148,94,0.3)", borderRadius: 10, padding: "8px 10px", marginBottom: 10 }}>
              <input type="checkbox" checked={!!c.checked} onChange={(e) => update({ checked: e.target.checked })} style={{ marginTop: 6 }} />
              {L(`همهٔ عکس‌ها رو چک کردم: نام خانوادگی، UCI، شماره پرونده و پاسپورت، آدرس، ایمیل و بارکدها پوشونده شدن (${hidden} کادر) و فقط اسم کوچیک دیده می‌شه.`, `I checked every picture: the family name, UCI, application and passport numbers, address, email and barcodes are covered (${hidden} box${hidden === 1 ? "" : "es"}) and only the first name shows.`)}
            </label>
          )}
          <Button className="w-full" disabled={(fresh && !c.checked) || c.busy || tooMany || !c.images.length} onClick={() => draw()}>
            {c.busy ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
            {c.busy ? L(`در حال ساخت استوری‌ها… ${c.progress || ""}`, `Making the stories… ${c.progress || ""}`) : c.stories ? L(`ساخت دوباره (${nums.length} استوری)`, `Make again (${nums.length} ${nums.length === 1 ? "story" : "stories"})`) : L(`ساخت ${nums.length} استوری`, `Make ${nums.length} ${nums.length === 1 ? "story" : "stories"}`)}
          </Button>
          {c.error && <div style={{ marginTop: 8, fontSize: 12, color: C.reject, unicodeBidi: "plaintext", textAlign: "start" }}>⚠️ {c.error}</div>}

          {c.stories && (
            <div style={{ marginTop: 12 }}>
              {section(
                L("استوری‌ها", "Stories"),
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginBottom: 10 }}>
                    {c.stories.map((st, k) => (
                      <div key={k} style={{ border: `1px solid ${C.line}`, borderRadius: 12, overflow: "hidden", background: C.surface }}>
                        {st.url ? (
                          <a href={st.url} target="_blank" rel="noreferrer">
                            <img src={st.url} alt={L("استوری ", "Story ") + (k + 1)} style={{ display: "block", width: "100%", aspectRatio: "9 / 16", objectFit: "cover" }} />
                          </a>
                        ) : (
                          <div style={{ aspectRatio: "9 / 16", display: "grid", placeItems: "center", padding: 8, fontSize: 12, color: C.reject, unicodeBidi: "plaintext" }}>⚠️ {st.error}</div>
                        )}
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <Button variant="outline" onClick={() => download()} disabled={!c.stories.some((x) => x.url)}>
                      <Download aria-hidden /> {L("دانلود", "Download")}
                    </Button>
                    <Button variant="outline" onClick={toCalendar} disabled={!c.stories.some((x) => x.url) || c.calendar === "…" || /^\/calendar/.test(c.calendar || "")}>
                      {c.calendar === "…" ? <Loader2 className="animate-spin" aria-hidden /> : <CalendarPlus aria-hidden />} {L("به تقویم محتوا", "To the content calendar")}
                    </Button>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    {c.notDone && <div style={{ fontSize: 12, color: C.orangeDeep || C.text2, marginBottom: 6, lineHeight: 1.7 }}>{L("این بخش از یادداشت انجام نشد:", "This part of the note was not done:")} {c.notDone}</div>}
                    <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 4 }}>{L("یادداشت برای استوری", "Note for the stories")}</div>
                    <Textarea
                      rows={2}
                      value={storyNote}
                      onChange={(e) => setStoryNote(e.target.value)}
                      dir={uiDir()}
                      placeholder={L("مثلاً: متن کوتاه‌تر، پس‌زمینه سرمه‌ای، اسم رو بالاتر بیار", "e.g. shorter text, navy background, move the name higher")}
                      style={{ fontFamily: FA, lineHeight: 1.7, fontSize: 12.5 }}
                    />
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <Button size="sm" className="mt-1.5" disabled={!storyNote.trim() || restyling || c.busy} onClick={restyle}>
                        {restyling || c.busy ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />} {L("اصلاح و ساخت دوباره", "Fix and make again")}
                      </Button>
                      <Learn on={!!learnOn.story} setOn={(v) => setLearnOn((l) => ({ ...l, story: v }))} />
                    </div>
                  </div>
                  {/^\/calendar/.test(c.calendar || "") && (
                    <div style={{ marginTop: 8, fontSize: 12.5 }}>
                      ✓ {L("به‌عنوان پیش‌نویس به تقویم اضافه شد (بعد از تأیید حامد منتشر می‌شه):", "Added to the calendar as a draft (it is published after Hamed approves it):")} <a href={c.calendar} style={{ color: C.teal, fontWeight: 700 }}>{L("باز کردن", "Open")}</a>
                    </div>
                  )}
                  {/^error:/.test(c.calendar || "") && <div style={{ marginTop: 8, fontSize: 12, color: C.reject, unicodeBidi: "plaintext" }}>⚠️ {c.calendar.slice(6)}</div>}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function VisaResults({ C, learn }) {
  const [images, setImages] = useState([]);
  const [notes, setNotes] = useState(""); // the team's own lines: timeline, visa type, age…
  const [saved, setSaved] = useState([]); // cases the team saved (covered pictures only)
  const [pending, setPending] = useState([]); // cases being worked on, held in the server's memory
  const [cur, setCur] = useState(null); // the case opened
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef(null);
  const editTimer = useRef(null);
  const unsent = useRef(null); // { c, saved } an edit waiting for its timer, sent at once if the page closes
  const rescanned = useRef(new Set());
  const draftReady = useRef(false);

  const load = () =>
    fetch("/api/visa-cases", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        const cases = Array.isArray(j.cases) ? j.cases : [];
        const held = Array.isArray(j.pending) ? j.pending : [];
        // Cases this device still holds that the server lost (a restart) are listed and put back when
        // opened; a case the server has read that this device does not hold yet is copied here now, so
        // it survives a restart even if it was never opened.
        return deviceCases().then((mine) => {
          for (const d of mine) if (cases.some((c) => c.id === d.id)) dropFromDevice(d.id);
          const lost = mine.filter((d) => !held.some((p) => p.id === d.id) && !cases.some((c) => c.id === d.id));
          // the saved cases could not be read this time: the list keeps the ones it had
          setSaved((prev) => (j.error && !cases.length ? prev : cases));
          // A case sent but never read by the server (it restarted during the reading) is read again from
          // this device's copy, under the same id.
          setPending([...held, ...lost.map((d) => (d.status === "unread" ? { ...d, status: "reading", progress: "" } : d))]);
          for (const d of lost.filter((d) => d.status === "unread")) rescan(d.id);
          for (const p of held.filter((p) => p.status === "ready" && !mine.some((d) => d.id === p.id && d.status === "ready")).slice(0, 3)) {
            fetch("/api/visa-cases?id=" + encodeURIComponent(p.id), { cache: "no-store" })
              .then((r) => r.json())
              .then((j) => j.case && keepOnDevice(j.case))
              .catch(() => {});
          }
        });
      })
      // the server did not answer (a deploy, a restart): this device's own copies are shown meanwhile
      .catch(() =>
        deviceCases()
          .then((mine) => setPending((prev) => (prev.length ? prev : mine.map((d) => (d.status === "unread" ? { ...d, status: "reading", progress: "" } : d)))))
          .catch(() => {})
      );
  const startScan = async (id, pics, typed) => {
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "visa_scan", topic: { title_fa: `visa-results-${id}` }, images: pics.map(({ name, data }) => ({ name, data })), notes: typed, caseId: id }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.job) throw new Error(d.error || L("شروع نشد", "could not start"));
  };
  const rescan = async (id) => {
    if (rescanned.current.has(id)) return;
    rescanned.current.add(id);
    const full = await fromDevice(id);
    if (!full || !(full.images || []).length) return;
    try {
      await startScan(id, full.images, full.notes || "");
      setTimeout(load, 1500);
    } catch (e) {
      rescanned.current.delete(id);
    }
  };
  // The list comes from the server, so a case started before the page was left or closed is here;
  // while one is being read it is checked every few seconds.
  const reading = pending.some((p) => p.status === "reading");
  useEffect(() => {
    load();
    // the form as it was left: pictures and lines chosen but not sent yet
    draftOnDevice().then((d) => {
      if (d) {
        setImages((prev) => (prev.length ? prev : Array.isArray(d.images) ? d.images : []));
        setNotes((prev) => prev || String(d.notes || ""));
      }
      draftReady.current = true;
    });
    // An edit still waiting for its timer goes out now when the page is closed, refreshed or hidden.
    const flush = () => {
      const u = unsent.current;
      if (!u) return;
      unsent.current = null;
      clearTimeout(editTimer.current);
      if (u.saved) sendSavedEdit(u.c, { closing: true });
      else {
        sendEdit(u.c, { closing: true });
        keepOnDevice(u.c);
      }
    };
    const hidden = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  useEffect(() => {
    if (!draftReady.current) return;
    const t = setTimeout(() => keepDraft(images, notes), 300);
    return () => clearTimeout(t);
  }, [images, notes]);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && load(), reading ? 3000 : 20000);
    return () => clearInterval(t);
  }, [reading]);

  const addFiles = async (files) => {
    const list = [...(files || [])].filter((f) => /^image\//.test(f.type));
    if (!list.length) return;
    const shrunk = (await Promise.all(list.map(shrink))).filter(Boolean);
    setImages((prev) => [...prev, ...shrunk].slice(0, MAX));
  };

  // «ساخت خبر ویزا»: the server reads the pictures and keeps the case; the page only starts it. The case is
  // copied to this device first, so a restart of the server while it reads does not lose it.
  const create = async () => {
    const pics = images;
    const typed = notes.trim();
    const id = newId();
    const created = Date.now();
    setError("");
    setPending((prev) => [{ id, created, status: "reading", progress: "", count: pics.length }, ...prev]);
    await keepOnDevice({ id, created, images: pics, notes: typed });
    rescanned.current.add(id);
    setImages([]);
    setNotes("");
    keepDraft([], "");
    try {
      await startScan(id, pics, typed);
      setTimeout(load, 1500);
    } catch (e) {
      dropFromDevice(id);
      setPending((prev) => prev.filter((p) => p.id !== id));
      setImages(pics);
      setNotes(typed);
      setError(String(e.message || e));
    }
  };

  const openCase = async (row, isSaved) => {
    setError("");
    if (isSaved) {
      setCur(normalCase({ ...row, images: (row.covered || []).map((url) => ({ url })), saved: true }));
      return;
    }
    setOpening(row.id);
    try {
      const r = await fetch("/api/visa-cases?id=" + encodeURIComponent(row.id), { cache: "no-store" });
      let j = await r.json();
      // gone from the server: this device's copy puts it back
      if (!r.ok || !j.case) {
        const mine = await fromDevice(row.id);
        // never read by the server: its pictures go to be read again, not to be opened half-made
        if (mine && mine.status === "unread") {
          rescanned.current.delete(row.id);
          rescan(row.id);
          throw new Error(L("عکس‌ها دوباره در حال خوانده شدن‌اند؛ چند لحظه دیگه بازش کن", "The pictures are being read again; open it in a moment"));
        }
        if (mine) j = { case: await restoreToServer(mine) };
      }
      if (!j.case) throw new Error(j.error || L("باز نشد", "could not open"));
      // still being read, or its reading failed: nothing to open yet
      if (j.case.status === "reading") throw new Error(L("هنوز در حال خواندن عکس‌هاست؛ چند لحظه دیگه بازش کن", "The pictures are still being read; open it in a moment"));
      const c = normalCase(j.case);
      if (c.status === "ready") keepOnDevice(c);
      setCur(c);
    } catch (e) {
      setError(String(e.message || e));
      load();
    } finally {
      setOpening("");
    }
  };

  // Every change is kept a moment after it is made (Dec 7 2026: «save every time after each entry»): on a
  // case still being worked on, on the server and on this device; on a case already saved for the team,
  // its text and design in the saved record. Closing or refreshing the page sends what is still waiting.
  const update = (p) =>
    setCur((x) => {
      if (!x) return x;
      const next = { ...x, ...(typeof p === "function" ? p(x) : p) };
      const isSaved = !!(next.saved || next.status === "saved");
      if (!isSaved) {
        clearTimeout(editTimer.current);
        unsent.current = { c: next, saved: false };
        editTimer.current = setTimeout(() => {
          unsent.current = null;
          sendEdit(next);
          keepOnDevice(next);
        }, 400);
      } else if (x.saved && (next.texts !== x.texts || next.opts !== x.opts)) {
        clearTimeout(editTimer.current);
        unsent.current = { c: next, saved: true };
        editTimer.current = setTimeout(() => {
          unsent.current = null;
          sendSavedEdit(next).then((ok) => !ok && setCur((y) => (y && y.id === next.id ? { ...y, error: L("تغییر متن ذخیره نشد؛ دوباره امتحان کن", "The text change was not saved; try again") } : y)));
        }, 1200);
      }
      return next;
    });

  // Leaving the case: what is still waiting is sent first, so the list read next has it.
  const leave = async () => {
    const u = unsent.current;
    unsent.current = null;
    clearTimeout(editTimer.current);
    if (u && u.saved) await sendSavedEdit(u.c);
    else if (u) {
      sendEdit(u.c);
      await keepOnDevice(u.c);
    }
  };

  if (cur) {
    return (
      <Card dir={uiDir()} className="p-3.5" style={{ fontFamily: FA, marginBottom: 12 }}>
        <VisaCase
          c={cur}
          C={C}
          learn={learn}
          update={update}
          onBack={async () => {
            await leave();
            setCur(null);
            load();
          }}
          onArchive={async () => {
            await fetch("/api/visa-cases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: cur.id, archive: true }) }).catch(() => {});
            dropFromDevice(cur.id);
            setCur(null);
            load();
          }}
        />
      </Card>
    );
  }

  const rows = [...pending.map((p) => ({ ...p, isSaved: false })), ...saved.filter((s) => !pending.some((p) => p.id === s.id)).map((s) => ({ ...s, isSaved: true }))];
  return (
    <Card dir={uiDir()} className="p-3.5" style={{ fontFamily: FA, marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 14.5, marginBottom: 4 }}>
        <Sparkles size={17} aria-hidden /> {L("خبر ویزا (نتایج ویزای مشتری‌ها)", "Visa news (clients' visa results)")}
      </div>
      <div style={{ fontSize: 12, color: C.text2, lineHeight: 1.8, marginBottom: 10 }}>
        {L("عکس نامهٔ اپرووال و تایم‌لاین رو بذار (تا ۱۰ عکس) و اطلاعات پرونده رو بنویس. یک خبر ویزا به فهرست پایین اضافه می‌شه؛ بازش کن تا اطلاعات شخصی، متن و طراحی استوری رو چک و درست کنی. می‌تونی از صفحه بری؛ کار روی سرور ادامه پیدا می‌کنه.", "Add pictures of the approval letter and the application timeline (up to 10) and write the case details. A visa news item is added to the list below; open it to check and fix the personal details, the story text and the design. You can leave the page; the work carries on on the server.")}
      </div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          addFiles(e.dataTransfer.files);
        }}
        onClick={() => fileRef.current && fileRef.current.click()}
        role="button"
        tabIndex={0}
        style={{ border: `2px dashed ${C.line}`, borderRadius: 12, padding: images.length ? 10 : "20px 10px", textAlign: "center", cursor: "pointer", fontSize: 12.5, color: C.text2, background: C.surface }}
      >
        {images.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {images.map((im, i) => (
              <div key={i} style={{ position: "relative", width: 76, height: 76, borderRadius: 9, overflow: "hidden", border: `1px solid ${C.line}` }}>
                <img src={im.data} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                <button aria-label={L("حذف عکس", "Remove picture")} onClick={(e) => { e.stopPropagation(); setImages((prev) => prev.filter((_, j) => j !== i)); }} style={{ position: "absolute", top: 3, right: 3, width: 20, height: 20, borderRadius: 99, border: "none", background: "rgba(0,0,0,0.6)", color: "#fff", cursor: "pointer", padding: 0, display: "grid", placeItems: "center" }}>
                  <X size={12} aria-hidden />
                </button>
              </div>
            ))}
            {images.length < MAX && (
              <div style={{ width: 76, height: 76, borderRadius: 9, border: `1px dashed ${C.line}`, display: "grid", placeItems: "center", color: C.text3 }}>
                <ImagePlus size={20} aria-hidden />
              </div>
            )}
          </div>
        ) : (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ImagePlus size={16} aria-hidden /> {L("عکس‌ها رو اینجا بکش، بزن تا انتخاب کنی، یا Ctrl+V (حداکثر ۱۰)", "Drag pictures here, tap to choose, or Ctrl+V (up to 10)")}
          </span>
        )}
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      </div>
      <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 4 }}>{L("اطلاعات پرونده (اختیاری)", "Case details (optional)")}</div>
        <Textarea
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          dir={uiDir()}
          placeholder={L("مثلاً: خانم مریم، اجازه کار همسر worker، اقدام از خارج از کانادا، سن ۲۸، ثبت درخواست 2025/05/14، تأیید 2025/06/18", "e.g. Ms Maryam, spousal work permit (worker), applied from outside Canada, age 28, submitted 2025/05/14, approved 2025/06/18")}
          style={{ fontFamily: FA, lineHeight: 1.8 }}
        />
      </div>
      <Button className="mt-2.5 w-full" disabled={!images.length} onClick={create}>
        <ScanSearch aria-hidden /> {L(`ساخت خبر ویزا (${images.length} عکس)`, `Make visa news (${images.length} picture${images.length === 1 ? "" : "s"})`)}
      </Button>
      {error && <div style={{ marginTop: 8, fontSize: 12, color: C.reject, unicodeBidi: "plaintext", textAlign: "start" }}>⚠️ {error}</div>}

      {rows.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8 }}>{L("خبرهای ویزا", "Visa news")}</div>
          {rows.map((c) => {
            const busy = c.status === "reading";
            const label = busy ? L(`در حال خواندن عکس‌ها… ${c.progress || ""}`, `Reading the pictures… ${c.progress || ""}`) : c.status === "error" ? L(`خواندن انجام نشد: ${c.error || ""}`, `Reading failed: ${c.error || ""}`) : shownName(c);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => !busy && c.status !== "error" && openCase(c, c.isSaved)}
                style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "11px 12px", marginBottom: 7, borderRadius: 12, border: `1px solid ${C.line}`, background: C.surface, cursor: busy ? "default" : "pointer", fontFamily: FA, textAlign: isFa() ? "right" : "left" }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  {busy || opening === c.id ? <Loader2 className="animate-spin" size={16} aria-hidden /> : <Megaphone size={16} aria-hidden />}
                  <span style={{ fontWeight: 800, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: c.status === "error" ? C.reject : C.text }}>{L("خبر ویزا", "Visa news")} · {label}</span>
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: C.text3, whiteSpace: "nowrap" }}>
                  {busy ? L("در حال خواندن", "Reading") : c.isSaved ? "✓ " + L("استوری ساخته شد", "Story made") : c.status === "error" ? "" : L("منتظر بررسی", "Waiting for review")} · {when(c.created)}
                  {c.status === "error" && (
                    <span
                      role="button"
                      aria-label={L("حذف", "Remove")}
                      onClick={(e) => {
                        e.stopPropagation();
                        dropFromDevice(c.id);
                        fetch("/api/visa-cases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: c.id, archive: true }) }).then(load, load);
                      }}
                    >
                      <X size={14} aria-hidden />
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}

"use client";

// The files of a carousel post, every page whole and numbered (Hamed, Dec 7 2026: «تمام صفحات رو کامل
// ببینم، صفحه ۱ ۲ ۳ ۴، جابجا بکنم، ریموو بکنم، و توی کارت‌های موجود مدیا اضافه بکنم»). A tap opens the
// page large; arrows or a drag change the order; the bin takes one page out; a Drive link adds a file
// (a folder link reads the whole folder, through the composer). Without onChange it only shows.

import { useState } from "react";
import { ChevronLeft, ChevronRight, Play, Plus, Trash2, X } from "lucide-react";
import { L } from "../../lib/i18n";
import c from "./publishing.module.css";

export const MAX_FILES = 20; // the server's MAX_MEDIA in lib/calendar/model.js

// A private Drive picture is shown through the app (read as the service account); Drive's own thumbnail behind it.
export function albumThumb(m) {
  const id = (String((m && m.url) || "").match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || String((m && m.url) || "").match(/[?&]id=([A-Za-z0-9_-]{10,})/) || [])[1];
  return id ? `url(/api/calendar/drive-folder?file=${id}), url(https://drive.google.com/thumbnail?id=${id}&sz=w800)` : `url(${m.url})`;
}

const isFolder = (u) => /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//.test(u || "");

export default function AlbumEditor({ items, onChange, onFolder }) {
  const [open, setOpen] = useState(-1);
  const [drag, setDrag] = useState(-1);
  const [link, setLink] = useState("");
  const [kind, setKind] = useState("image");
  const edit = typeof onChange === "function";

  const move = (from, to) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = items.slice();
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  const remove = (i) => {
    if (!window.confirm(L(`صفحهٔ ${i + 1} حذف بشه؟`, `Remove page ${i + 1}?`))) return;
    onChange(items.filter((_, k) => k !== i));
    setOpen(-1);
  };
  const add = () => {
    const u = link.trim();
    if (!u) return;
    if (isFolder(u)) {
      if (onFolder) onFolder(u);
      setLink("");
      return;
    }
    if (!/^https:\/\/\S+$/i.test(u)) return window.alert(L("یه لینک کامل https:// بذار", "Paste a full https:// link"));
    if (items.length >= MAX_FILES) return window.alert(L(`یه پست حداکثر ${MAX_FILES} فایل داره`, `A post holds at most ${MAX_FILES} files`));
    onChange([...items, { kind, url: u }]);
    setLink("");
  };

  const shown = open >= 0 && items[open];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%" }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: 10 }}>
        {items.map((m, i) => (
          <div
            key={m.url + i}
            draggable={edit}
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => edit && e.preventDefault()}
            onDrop={() => { if (drag >= 0) move(drag, i); setDrag(-1); }}
            style={{ display: "flex", flexDirection: "column", gap: 4, opacity: drag === i ? 0.5 : 1 }}
          >
            <button
              type="button"
              onClick={() => setOpen(i)}
              title={L("بزرگ نشون بده", "Show it large")}
              style={{ position: "relative", aspectRatio: "4 / 5", width: "100%", border: "1px solid var(--line)", borderRadius: 8, background: "#0b0f14 center / contain no-repeat", backgroundImage: m.kind === "image" ? albumThumb(m) : undefined, cursor: "zoom-in", padding: 0, color: "#fff", display: "grid", placeItems: "center" }}
            >
              {m.kind === "video" && <Play size={22} fill="currentColor" aria-hidden />}
              <span style={{ position: "absolute", top: 6, left: 6, minWidth: 22, height: 22, borderRadius: 11, background: "rgba(0,0,0,.65)", color: "#fff", fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center", padding: "0 6px" }}>{i + 1}</span>
            </button>
            {edit && (
              <div style={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                <button type="button" className={c.btn} style={{ height: 28, padding: "0 6px" }} disabled={i === 0} onClick={() => move(i, i - 1)} title={L("یکی جلوتر", "One earlier")} aria-label={L("یکی جلوتر", "One earlier")}><ChevronLeft size={15} /></button>
                <button type="button" className={c.btn} style={{ height: 28, padding: "0 6px" }} onClick={() => remove(i)} title={L("حذف این صفحه", "Remove this page")} aria-label={L("حذف این صفحه", "Remove this page")}><Trash2 size={15} /></button>
                <button type="button" className={c.btn} style={{ height: 28, padding: "0 6px" }} disabled={i === items.length - 1} onClick={() => move(i, i + 1)} title={L("یکی عقب‌تر", "One later")} aria-label={L("یکی عقب‌تر", "One later")}><ChevronRight size={15} /></button>
              </div>
            )}
          </div>
        ))}
      </div>

      {edit && items.length < MAX_FILES && (
        <div className={c.row}>
          <select className={c.select} value={kind} onChange={(e) => setKind(e.target.value)} aria-label={L("نوع فایل", "File kind")}>
            <option value="image">{L("عکس", "Image")}</option>
            <option value="video">{L("ویدیو", "Video")}</option>
          </select>
          <input data-no-voice className={`${c.input} ${c.grow}`} value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={L("لینک Google Drive یک فایل یا یک پوشه", "Google Drive link of a file or a folder")} />
          <button type="button" className={c.btn} onClick={add}><Plus size={15} /> {L("افزودن", "Add")}</button>
        </div>
      )}

      {shown && (
        <div onMouseDown={(e) => e.target === e.currentTarget && setOpen(-1)} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.85)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ position: "relative", width: "min(92vw, 560px)", height: "min(86vh, 700px)", background: "#0b0f14 center / contain no-repeat", backgroundImage: shown.kind === "image" ? albumThumb(shown) : undefined, borderRadius: 10, display: "grid", placeItems: "center", color: "#fff" }}>
            {shown.kind === "video" && <a href={shown.url} target="_blank" rel="noreferrer" style={{ color: "#fff" }}>{L("باز کردن ویدیو", "Open the video")}</a>}
            <span style={{ position: "absolute", top: 10, left: 10, background: "rgba(0,0,0,.65)", borderRadius: 12, padding: "2px 10px", fontWeight: 700 }}>{L(`${open + 1} از ${items.length}`, `${open + 1} of ${items.length}`)}</span>
            <button type="button" onClick={() => setOpen(-1)} aria-label={L("بستن", "Close")} style={{ position: "absolute", top: 8, right: 8, background: "rgba(0,0,0,.65)", border: 0, color: "#fff", borderRadius: 16, width: 32, height: 32, cursor: "pointer" }}><X size={18} /></button>
            {open > 0 && <button type="button" onClick={() => setOpen(open - 1)} aria-label={L("قبلی", "Previous")} style={{ position: "absolute", left: 6, top: "50%", background: "rgba(0,0,0,.55)", border: 0, color: "#fff", borderRadius: 18, width: 36, height: 36, cursor: "pointer" }}><ChevronLeft size={20} /></button>}
            {open < items.length - 1 && <button type="button" onClick={() => setOpen(open + 1)} aria-label={L("بعدی", "Next")} style={{ position: "absolute", right: 6, top: "50%", background: "rgba(0,0,0,.55)", border: 0, color: "#fff", borderRadius: 18, width: 36, height: 36, cursor: "pointer" }}><ChevronRight size={20} /></button>}
            {edit && <button type="button" className={c.btn} onClick={() => remove(open)} style={{ position: "absolute", bottom: 10, background: "rgba(0,0,0,.65)", color: "#fff", borderColor: "transparent" }}><Trash2 size={15} /> {L("حذف این صفحه", "Remove this page")}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

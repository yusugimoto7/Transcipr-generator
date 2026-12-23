"use client";

import "./editor.css";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, s, Shell } from "../../../ui";
import { L, getLang } from "../../../../../lib/i18n";
import { mountEditor } from "./editor";

// The hand editor opens on the project's latest cut version while it waits for review; whatever is
// made here comes back as the next version, reviewed and approved like every other one.
//
// It opens on the whole original footage with the automatic cut laid out as clips (Hamed, 4 Nov 2026:
// "like CapCut or Premiere: when something was cut too much, I drag the clip's edge back"). The original
// plays from a light copy the worker makes; while a project that was cut before the copy existed waits
// for it, the version itself can still be edited the old way.
const POLL_MS = 15000;

// A second of the version -> the original's second, through the version's cut map (its pieces, in order)
function toSource(pieces, t) {
  let acc = 0;
  for (const p of pieces) {
    const d = (p.out - p.in) / (p.speed || 1);
    if (t <= acc + d + 1e-6) return p.in + Math.max(0, t - acc) * (p.speed || 1);
    acc += d;
  }
  return pieces.length ? pieces[pieces.length - 1].out : t;
}

export default function Page({ params }) {
  const host = useRef(null);
  const [state, setState] = useState({ phase: "loading" });
  const ctx = useRef({});

  function open(mode) {
    const { d, run, base } = ctx.current;
    if (ctx.current.destroy) return;
    setState({ phase: "ready" });
    const source = mode === "source";
    // the version's subtitle lines when its cut came with them: shown over the footage and typed over in the editor
    const pieces = (base && base.pieces) || [];
    const subtitles = (ctx.current.lines || []).map((l) => {
      const src = pieces.length ? [toSource(pieces, l.start), toSource(pieces, l.end)] : null;
      const [a, b] = source ? src || [l.start, l.end] : [l.start, l.end];
      return { n: l.n, text: String(l.text || "").replace(/\u00a0/g, " "), a, b: Math.max(b, a + 0.2), src_s: src ? Math.round(src[0] * 100) / 100 : null };
    });
    ctx.current.destroy = mountEditor(host.current, {
      subtitles: source || pieces.length ? subtitles : [],
      subDir: (run.result && run.result.language) === "en" ? "ltr" : "rtl",
      src: `/api/editing/projects/${params.id}/media?run=${source ? "source" : run.id}`,
      strip: `/api/editing/projects/${params.id}/filmstrip?run=${source ? "source" : run.id}`,
      basis: source ? "source" : undefined,
      initial: source ? base.pieces : undefined,
      // saved as you go: the edit left last time reopens; each change is kept on the server a moment later
      draft: ctx.current.draft && (ctx.current.draft.basis === "source") === source ? ctx.current.draft : null,
      onDraft: (edit) => api(`/projects/${params.id}/draft`, { method: "PUT", body: { base_run_id: run.id, ...edit } }),
      onDraftImage: (key, image) => api(`/projects/${params.id}/draft`, { method: "POST", body: { key, image } }).then((r) => r.path),
      draftImage: (key) => `/api/editing/projects/${params.id}/draft?img=${encodeURIComponent(key)}`,
      title: `${d.project.title} · ${L(`نسخهٔ ${run.version}`, `version ${run.version}`)}`,
      version: run.version,
      t: L,
      rtl: getLang() === "fa",
      onClose: () => (window.location.href = `/editing/p/${params.id}`),
      canApprove: !!d.can_approve,
      onSave: async (cut, { approve = false } = {}) => {
        await api(`/projects/${params.id}/edit`, { method: "POST", body: { run_id: run.id, ...cut, approve } });
        window.location.href = `/editing/p/${params.id}`;
      },
    });
  }

  useEffect(() => {
    let gone = false, timer = null, asked = false;
    const check = async () => {
      const { run } = ctx.current;
      const base = await api(`/projects/${params.id}/edit?run=${run.id}`);
      if (gone) return;
      ctx.current.base = base;
      // a version with no cut map (made before the map was kept) can only be edited on itself
      if (base.ready && base.pieces.length) return open("source");
      if (!base.pieces.length) return open("version");
      if (base.error && asked) return setState({ phase: "waiting", error: base.error });
      if (!asked) {
        asked = true;
        await api(`/projects/${params.id}/edit`, { method: "POST", body: { action: "source" } }).catch((e) => !gone && setState({ phase: "waiting", error: e.message }));
      }
      if (!gone) {
        setState((x) => (x.error ? x : { phase: "waiting" }));
        timer = setTimeout(() => check().catch((e) => !gone && setState({ phase: "waiting", error: e.message })), POLL_MS);
      }
    };
    api(`/projects/${params.id}`)
      .then((d) => {
        if (gone) return;
        // the cut's current version: subtitles or graphics may be the version changed last
        const run = d.runs.find((r) => r.id === ((d.tracks || {}).base || d.project.latest_run_id));
        const ok = run && (run.stage || "cut") === "cut" && ["review", "approved"].includes(run.status) && run.result && run.result.preview;
        if (!ok) return setState({ phase: "closed" });
        ctx.current = { d, run };
        // the subtitles on this cut: made with it, else the Subtitles step's current version made on it (same seconds)
        const subRun = d.runs.find((r) => r.id === (d.tracks || {}).subtitles && r.base && r.base.cut === run.id);
        const from = run.result && run.result.with_subtitles ? run : subRun;
        const lines = from
          ? api(`/projects/${params.id}/subtitles?run=${from.id}`).then((r) => { ctx.current.lines = r.lines || []; }).catch(() => {})
          : Promise.resolve();
        return Promise.all([lines, api(`/projects/${params.id}/draft?run=${run.id}`).then((r) => { ctx.current.draft = r.draft; }).catch(() => {})])
          .then(check);
      })
      .catch((e) => !gone && setState({ phase: "error", error: e.message }));
    return () => {
      gone = true;
      clearTimeout(timer);
      if (ctx.current.destroy) ctx.current.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  const retry = () => {
    setState({ phase: "waiting" });
    api(`/projects/${params.id}/edit`, { method: "POST", body: { action: "source" } })
      .then(() => window.location.reload())
      .catch((e) => setState({ phase: "waiting", error: e.message }));
  };

  return (
    <>
      <div ref={host} />
      {state.phase !== "ready" && (
        <Shell>
          <div className={s.card}>
            {state.phase === "loading" && <p className={s.muted}>{L("در حال باز کردن…", "Opening…")}</p>}
            {state.phase === "waiting" && (
              <>
                <h3 style={{ marginTop: 0 }}>{L("آماده کردن فیلم اصلی برای ویرایشگر", "Preparing the original footage for the editor")}</h3>
                {!state.error ? (
                  <p className={s.muted}>
                    {L(
                      "ویرایشگر روی کل فیلم اصلی باز می‌شه و تکه‌ها همون برش اتوماتیک‌اند، تا هر جا زیادی بریده شده با کشیدن لبهٔ تکه برش گردونی. برای این پروژه یک نسخهٔ سبک از فیلم اصلی ساخته می‌شه؛ معمولاً ۳ تا ۸ دقیقه طول می‌کشه و این صفحه خودش باز می‌شه.",
                      "The editor opens on the whole original footage with the automatic cut as clips, so wherever too much was cut you drag the clip's edge back. A light copy of the original is being made for this project; it usually takes 3 to 8 minutes, and this page opens by itself."
                    )}
                  </p>
                ) : (
                  <>
                    <div className={s.error}>{L("نسخهٔ سبک فیلم اصلی ساخته نشد: ", "The light copy of the original was not made: ") + state.error}</div>
                    <p>
                      <button className={s.btn} onClick={retry}>{L("دوباره امتحان کن", "Try again")}</button>
                    </p>
                  </>
                )}
                <p className={s.muted}>{L("تا اون موقع می‌تونی فقط روی همین نسخه کار کنی (بدون چیزهایی که برش حذف کرده).", "Meanwhile you can edit this version only (without what the cut removed).")}</p>
                <p>
                  <button className={s.btn} onClick={() => open("version")}>{L("ویرایش فقط روی همین نسخه", "Edit this version only")}</button>
                </p>
              </>
            )}
            {state.phase === "closed" && (
              <p>{L("ویرایشگر روی نسخهٔ فعلی برش باز می‌شه، وقتی آمادهٔ بازبینیه یا تأیید شده. این پروژه الان چنین نسخه‌ای نداره (شاید هنوز در حال ساخته).", "The editor opens on the cut's current version once it is ready for review or approved. This project has none right now (it may still be in the making).")}</p>
            )}
            {state.phase === "error" && <div className={s.error}>{state.error}</div>}
            <Link href={`/editing/p/${params.id}`}>{L("برگشت به پروژه", "Back to the project")}</Link>
          </div>
        </Shell>
      )}
    </>
  );
}

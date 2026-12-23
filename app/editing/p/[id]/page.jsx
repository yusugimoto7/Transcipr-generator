"use client";

import { CalendarCheck, CalendarPlus, Check, ChevronDown, Clapperboard, Copy, Languages, FileCheck, Film, FolderOpen, ImagePlus, Lock, Mic, Scissors, Share2, Sparkles, Subtitles, Trash2, Users, X } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, s, Shell, Pill, Mixed, fmt, when, ACTIVE, Avatar, DriveVideo, dubHref, statusName } from "../../ui";
import VoiceCorrections from "./VoiceCorrections";
import SubtitleStyle, { EMPTY_SUB } from "../../SubtitleStyle";
import GraphicsTemplates from "../../GraphicsTemplates";
import MicButton from "../../../voice/MicButton";
import { L, uiDir } from "../../../../lib/i18n";

// Display names are pairs (lib/i18n.js), read with L() when drawn.
const KIND = { reel: ["ریل 9:16", "Reel 9:16"], youtube: ["YouTube 16:9", "YouTube 16:9"], course: ["درس دوره", "Course lesson"] };
const LANG = { fa: ["فارسی", "Farsi"], en: ["انگلیسی", "English"] };

// A section that stays closed until it is opened: the details of a cut are there when wanted,
// out of the way otherwise.
function Fold({ title, count, children, extra = null }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={s.card}>
      <div className={s.row}>
        <button type="button" className={`${s.foldHead} ${s.grow}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={18} className={open ? s.foldOpen : s.foldShut} aria-hidden />
          <span className={s.h2}>{title}</span>
          {count !== undefined && <span className={s.kbBadge}>{count}</span>}
        </button>
        {open && extra}
      </div>
      {open && children}
    </div>
  );
}

// Stages after the cut (english-sugimotovisa: video-transcribe, video-motion-graphics skills).
const STAGE = { cut: ["برش", "Cut"], dub: ["دوبله", "Dub"], twin: ["ویدیوی توین", "Twin video"], subtitles: ["زیرنویس", "Subtitles"], graphics: ["موشن‌گرافیک", "Motion graphics"] };
const stageOf = (r) => (r && r.stage) || "cut";
const runName = (r) =>
  stageOf(r) === "cut"
    ? L(`نسخهٔ ${r.version}`, `Version ${r.version}`)
    : stageOf(r) === "dub"
      ? L(`دوبله ${r.version}`, `Dub ${r.version}`)
    : stageOf(r) === "twin"
      ? L(`توین ${r.version}`, `Twin ${r.version}`)
    : stageOf(r) === "graphics"
      ? r.step === "plan"
        ? L(`طرح گرافیک ${r.version}`, `Graphics plan ${r.version}`)
        : L(`گرافیک ${r.version}`, `Graphics ${r.version}`)
      : L(`زیرنویس ${r.version}`, `Subtitles ${r.version}`);
const STAGE_STATUS = {
  twin: { preparing: ["در حال آماده‌سازی", "Preparing"], deciding: ["در حال صداگذاری جمله‌ها", "Voicing the sentences"], rendering: ["HeyGen در حال ساخت توین", "HeyGen is drawing the twin"] },
  dub: { preparing: ["در حال آماده‌سازی", "Preparing"], deciding: ["در حال ترجمه و صداگذاری", "Translating and voicing"], rendering: ["در حال هماهنگی لب‌ها", "Lip sync"], verifying: ["در حال بررسی", "Checking"] },
  subtitles: { deciding: ["در حال نوشتن زیرنویس", "Writing subtitles"], rendering: ["در حال چسباندن زیرنویس", "Burning subtitles"], preparing: ["در حال گرفتن برش", "Getting the cut"] },
  graphics: { deciding: ["در حال خواندن کلمه‌ها", "Reading the words"], rendering: ["در حال ساخت گرافیک", "Rendering graphics"], preparing: ["در حال گرفتن برش", "Getting the cut"] },
};
const statusLabel = (r) => {
  const pair = (STAGE_STATUS[stageOf(r)] || {})[r.status];
  if (pair) return L(pair);
  return r.step === "plan" && r.status === "review" ? L("طرح آماده است", "Plan ready") : undefined;
};

// What the dub pipeline reports: its own checks, the translator's notes (anything left out as
// unclear), the spoken script and the post caption.
// A speaker nobody in the people list matched: a name and a voice here make them a person, with the voice
// print the worker took in this version, so the next version (and every later video) recognises them.
function NamePerson({ run, speaker, onDone }) {
  const [voices, setVoices] = useState(null);
  const [name, setName] = useState("");
  const [voice, setVoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/voices").then((v) => {
      setVoices(v);
      const g = speaker.sounds === "male" ? "male" : "female";
      setVoice(((v[g] || [])[0] || {}).voice_id || "");
    }).catch((e) => setErr(e.message));
  }, [speaker.sounds]);
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await api("/people", { method: "POST", body: { name, voice_id: voice, run_id: run.id, speaker: speaker.id } });
      onDone(name);
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <div className={s.row} style={{ marginTop: 6 }}>
      <input className={`${s.input} ${s.grow}`} value={name} onChange={(e) => setName(e.target.value)} placeholder={L("اسم این نفر", "This person's name")} />
      <select className={`${s.select} ${s.grow}`} value={voice} onChange={(e) => setVoice(e.target.value)}>
        {voices && ["female", "male"].map((g) => (
          <optgroup key={g} label={g === "female" ? L("صدای زن", "Female voices") : L("صدای مرد", "Male voices")}>
            {(voices[g] || []).map((v) => (
              <option key={v.voice_id} value={v.voice_id}>{v.name}</option>
            ))}
          </optgroup>
        ))}
      </select>
      <button className={`${s.btn} ${s.primary}`} disabled={busy || !name.trim() || !voice} onClick={save}>
        {L("ذخیره در فهرست افراد", "Save to the people list")}
      </button>
      {err && <div className={s.error}>{err}</div>}
    </div>
  );
}

// A twin video (english-sugimotovisa cmd_twin): how it was voiced, the script it speaks, and, while it is
// reviewed or approved, the script again in a box to change and make the video again from. A new version
// is a new HeyGen render, so it is asked once more before it starts.
function TwinDetails({ r, run, project, isLatest, reload }) {
  const script = r.script || (r.sentences || []).map((x) => x.text).join(" ") || "";
  const [text, setText] = useState(script);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const changed = text.trim() !== script.trim();
  const can = isLatest && ["review", "approved"].includes(run.status);
  const again = async () => {
    if (!window.confirm(L("ویدیو با این متن از نو در HeyGen ساخته می‌شه (اعتبار مصرف می‌کنه). ادامه بدیم؟", "The video is made again in HeyGen from this text (it spends credits). Continue?"))) return;
    setBusy(true);
    setErr("");
    try {
      await api(`/projects/${project.id}/twin`, { method: "POST", body: { script: text } });
      await reload();
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <div className={s.card}>
      <h2 className={s.h2}>{L("ویدیوی توین", "Twin video")}</h2>
      <p className={s.muted}>
        {r.imported
          ? L("این ویدیو همون‌طور که HeyGen قبلاً ساخته بود آورده شده (صدای خود HeyGen). اگه از نو بسازیش، با صدای جمله‌به‌جملهٔ دوبله‌ها ساخته می‌شه.", "This video was brought in as HeyGen had made it (HeyGen's own voice). Made again, it is voiced sentence by sentence like the dubs.")
          : L("صدا مثل دوبله‌ها ساخته شده: هر جمله جدا با صدای حامد، با مکث‌های ثابت؛ توین لب‌هاش رو با همین صدا هماهنگ کرده.", "Voiced like the dubs: each sentence on its own in Hamed's voice, with the fixed pauses; the twin lip-syncs to that track.")}
        {r.voice && r.voice.speed ? " " + L(`سرعت ${r.voice.speed}.`, `Speed ${r.voice.speed}.`) : ""}
      </p>
      {can ? (
        <>
          <textarea className={s.textarea} dir="auto" rows={Math.min(14, Math.max(5, Math.ceil(text.length / 70)))} value={text} onChange={(e) => setText(e.target.value)} aria-label={L("متن ویدیو", "The video's script")} />
          {err && <div className={s.error}>{err}</div>}
          <div className={s.row} style={{ flexWrap: "wrap" }}>
            <button className={s.btn} disabled={busy || text.trim().length < 40 || (!changed && !r.imported)} onClick={again}>
              {busy ? L("در حال شروع…", "Starting…") : L(`ساخت دوباره با این متن (نسخهٔ ${run.version + 1})`, `Make it again from this text (version ${run.version + 1})`)}
            </button>
            {r.heygen && r.heygen.page && (
              <a className={s.muted} href={r.heygen.page} target="_blank" rel="noreferrer">{L("باز کردن در HeyGen", "Open in HeyGen")} ↗</a>
            )}
          </div>
        </>
      ) : (
        script && <p dir="auto" style={{ whiteSpace: "pre-wrap" }}>{script}</p>
      )}
    </div>
  );
}

function DubDetails({ r, run }) {
  const checks = r.checks || [];
  const notes = r.translator_notes || [];
  const [named, setNamed] = useState({});
  const STATUS = { matched: ["شناخته شد", "recognised"], by_order: ["به ترتیب گفتن", "by speaking order"], unknown: ["ناشناس", "unknown"] };
  return (
    <>
      <div className={s.card}>
        <h2 className={s.h2}>{L("بررسی قبل از بازبینی", "Checked before review")}</h2>
        {checks.length ? (
          <ul className={s.list}>
            {checks.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        ) : (
          <p className={s.muted}>{L("صدا بی‌بریدگی، کات‌ها سر جاشون و لب‌ها عوض شدن.", "No clipped words, the cuts are in place and the lips were redrawn.")}</p>
        )}
      </div>
      {notes.length > 0 && (
        <Fold title={L("یادداشت‌های مترجم (چیزهای نامشخص)", "Translator's notes (anything unclear)")} count={notes.length}>
          <ul className={s.list}>
            {notes.map((n, i) => (
              <li key={i} dir="auto">
                <Mixed text={n} />
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {(r.speakers || []).length > 0 && (
        <Fold title={L("گوینده‌ها", "Speakers")} count={r.speakers.length}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>{L("نفر", "Who")}</th>
                <th>{L("چطور", "How")}</th>
                <th>{L("صدا", "Voice")}</th>
                <th>{L("ثانیه", "Seconds")}</th>
                <th>{L("اولین جمله", "First line")}</th>
              </tr>
            </thead>
            <tbody>
              {r.speakers.map((x, i) => (
                <tr key={i}>
                  <td dir="auto">
                    {named[x.id] || x.name}
                    {x.status === "unknown" && !named[x.id] && <NamePerson run={run} speaker={x} onDone={(n) => setNamed((m) => ({ ...m, [x.id]: n }))} />}
                    {named[x.id] && <div className={s.muted}>{L("ذخیره شد؛ نسخهٔ بعد با صدای خودش ساخته می‌شه.", "Saved; the next version is made with their own voice.")}</div>}
                  </td>
                  <td>
                    {STATUS[x.status] ? L(STATUS[x.status]) : x.status}
                    {x.similarity ? ` ${Math.round(x.similarity * 100)}%` : ""}
                  </td>
                  <td>{x.voice}</td>
                  <td>{x.seconds}</td>
                  <td dir="auto">{x.first_text}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <small className={s.muted}>
            {L("یک نفر ناشناس: اسم و صدا بده و بعد «نسخهٔ جدید» بزن. اگه نفرها جابه‌جا شناخته شدن، در اصلاح بنویس «صداها رو عوض کن».", "An unknown speaker: give them a name and a voice, then make a new version. If the people were matched the wrong way round, write “swap the voices” as a correction.")}
          </small>
        </Fold>
      )}
      {(r.sentences || []).length > 0 && (
        <Fold title={L("متن دوبله", "The dubbed script")} count={r.sentences.length}>
          <ol className={s.list} dir={r.language === "fa" ? "rtl" : "ltr"}>
            {r.sentences.map((x, i) => (
              <li key={i}>
                {x.speaker ? <b dir="auto">{x.speaker}: </b> : null}
                {x.text}
              </li>
            ))}
          </ol>
        </Fold>
      )}
      {r.caption && (
        <Fold title={L("کپشن پیشنهادی", "Suggested caption")}>
          <p dir="auto" style={{ whiteSpace: "pre-wrap" }}>
            {r.caption}
            {"\n"}
            {(r.hashtags || []).join(" ")}
          </p>
        </Fold>
      )}
    </>
  );
}

// The steps are tracks (Hamed, Dec 23 2026: «یه ورژن اد ساب تایتل داشته باشم، یه ورژن موشن گرافیک … جفت اینا با هم
// موازی جلو بره»): the cut (or dub, or twin video), subtitles and motion graphics each have their own current
// version, and subtitles and motion graphics go on side by side from the approved cut. A tap opens that track.
const trackOf = (r) => ({ subtitles: "subtitles", graphics: "graphics" }[stageOf(r)] || "base");
function Steps({ runs, project, tracks, track, pick }) {
  const base = ["dub", "twin"].includes(project.start) ? project.start : "cut";
  const items = [["base", STAGE[base]], ["subtitles", STAGE.subtitles], ["graphics", STAGE.graphics]]
    // a project that started at a later step never had the ones before it
    .filter(([k]) => !(project.start === "subtitles" && k === "base") && !(project.start === "graphics" && k !== "graphics"));
  return (
    <ol className={s.steps}>
      {items.map(([k, label], i) => {
        const r = runs.find((x) => x.id === tracks[k]);
        const st = !r ? "off" : r.status === "approved" && r.delivery ? "done" : "on";
        return (
          <li key={k} className={`${st === "done" ? s.stepDone : st === "on" ? s.stepOn : ""} ${k === track ? s.stepSel : ""}`}>
            <button type="button" className={s.stepBtn} disabled={!r} onClick={() => r && pick(r.id)} aria-current={k === track ? "step" : undefined}>
              <span className={s.stepDot}>{st === "done" ? <Check size={13} /> : i + 1}</span>
              {L(label)}
              {r && <span className={s.stepSub}>{L(`نسخهٔ ${r.version} · `, `v${r.version} · `)}{statusLabel(r) || statusName(r.status)}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

// One tap back to an earlier version of the step on screen (Hamed, Dec 23 2026: «وقتی می‌رن موشن گرافیک دیگه
// نمی‌تونی برگردی عقب»): its approved versions before the current one, newest first; picking one opens it, where
// «Continue from this version» and «Back to editing» are. For the subtitles or graphics track, the cut's too.
function GoBack({ runs, tracks, track, current, pick }) {
  const cur = runs.find((r) => r.id === tracks[track]);
  if (!cur || ACTIVE.includes(cur.status)) return null;
  const earlier = runs
    .filter((r) => !Object.values(tracks).includes(r.id) && r.status === "approved" && r.delivery && CONTINUE.includes(stageOf(r)) && (trackOf(r) === track || trackOf(r) === "base"))
    .sort((a, b) => (b.approval?.at || b.updated_at || 0) - (a.approval?.at || a.updated_at || 0));
  if (!earlier.length) return null;
  return (
    <div className={s.row} style={{ alignItems: "center" }}>
      <span className={s.muted}>{L("برگشت به یک نسخهٔ قبل:", "Back to an earlier version:")}</span>
      {earlier.map((r) => (
        <button key={r.id} className={`${s.btn} ${r.id === current.id ? s.primary : ""}`} onClick={() => pick(r.id)}>
          {stageOf(r) === "cut" ? L(`برش · نسخهٔ ${r.version}`, `Cut · version ${r.version}`) : runName(r)}
        </button>
      ))}
    </div>
  );
}

// Subtitle settings on the project (Hamed, 10 Nov 2026): set before the subtitles start, or on a
// subtitles version in review, where "make it again in this style" redraws it (the words stay; the
// transcription is reused unless the language changed).
function SubtitleSettings({ project, reload, remake, open: startOpen = false }) {
  const [v, setV] = useState(() => ({ ...EMPTY_SUB, ...((project.settings || {}).subtitles || {}) }));
  const [open, setOpen] = useState(startOpen);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const shape = project.kind === "youtube" ? "landscape" : "portrait";
  const send = async (again) => {
    setBusy(again ? "remake" : "save");
    setError("");
    setSaved(false);
    try {
      await api(`/projects/${project.id}/subtitle-style`, { method: "POST", body: { subtitles: v, remake: !!again } });
      setSaved(true);
      await reload();
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  };
  return (
    <div className={s.card}>
      <button type="button" className={s.linkBtn} onClick={() => setOpen(!open)} aria-expanded={open} style={{ textAlign: "start", padding: 0 }}>
        <h2 className={s.h2} style={{ margin: 0 }}>
          <Subtitles size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("تنظیمات زیرنویس: جا، اندازه، فونت، سبک، زبان", "Subtitle settings: place, size, font, style, language")} {open ? "▴" : "▾"}
        </h2>
      </button>
      {open && (
        <>
          <SubtitleStyle value={v} onChange={(x) => { setV(x); setSaved(false); }} shape={shape} lang={project.language === "en" ? "en" : "fa"} />
          <div className={s.row}>
            {remake && (
              <button className={`${s.btn} ${s.primary}`} disabled={!!busy} onClick={() => send(true)}>
                {busy === "remake" ? L("در حال شروع…", "Starting…") : L("نسخهٔ جدید با این تنظیمات", "Make a new version in this style")}
              </button>
            )}
            <button className={s.btn} disabled={!!busy} onClick={() => send(false)}>
              {busy === "save" ? L("در حال ذخیره…", "Saving…") : remake ? L("فقط ذخیره برای نسخهٔ بعد", "Save for the next version only") : L("ذخیره", "Save")}
            </button>
            {saved && <span className={s.muted}>{L("ذخیره شد ✓", "Saved ✓")}</span>}
          </div>
          {remake && (
            <p className={s.muted} style={{ margin: 0, fontSize: 13 }}>
              {L("متن زیرنویس عوض نمی‌شه، فقط دوباره با این شکل کشیده می‌شه (اصلاحیه‌هایی که نوشتی هم اعمال می‌شن).", "The words stay; the subtitles are drawn again in this style (any corrections you wrote are applied too).")}
            </p>
          )}
          {error && <div className={s.error}>{error}</div>}
        </>
      )}
    </div>
  );
}

function NextSteps({ project, stages, reload }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [look, setLook] = useState(((project.settings || {}).graphics || {}).template || "canvas");
  if (!stages.length) return null;
  const go = async (stage) => {
    setBusy(stage);
    setError("");
    try {
      await api(`/projects/${project.id}/stage`, { method: "POST", body: { stage, ...(stage === "graphics" ? { template: look } : {}) } });
      await reload();
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  };
  return (
    <div className={s.card}>
      <h2 className={s.h2}>{L("مرحلهٔ بعد", "Next step")}</h2>
      <p className={s.muted}>{L("ویدیوی تأییدشده آماده است. زیرنویس و موشن‌گرافیک هر کدوم جدا و هم‌زمان از روی همین فایل ساخته می‌شن؛ هر کدوم نسخه، اصلاحیه و تأیید خودش رو داره. موشن‌گرافیک زیرنویس خودش رو فقط جاهایی که خودت توی تصویری می‌کشه، نه روی صحنه‌های تمام‌صفحه.", "The approved video is ready. Subtitles and motion graphics are made separately and at the same time from this file, each with its own versions, corrections and approval. Motion graphics draws its own subtitles only where you are on screen, not over full-screen graphics.")}</p>
      <div className={s.row}>
        {stages.includes("subtitles") && (
          <Button type="button" disabled={!!busy} onClick={() => go("subtitles")}>
            <Subtitles /> {busy === "subtitles" ? L("در حال شروع…", "Starting…") : L("افزودن زیرنویس", "Add subtitles")}
          </Button>
        )}
        {stages.includes("graphics") && (
          <Button type="button" disabled={!!busy} onClick={() => go("graphics")}>
            <Sparkles /> {busy === "graphics" ? L("در حال شروع…", "Starting…") : L("افزودن موشن‌گرافیک", "Add motion graphics")}
          </Button>
        )}
      </div>
      <p className={s.rule}>
        {L(
          "زیرنویس: زبان از خود ویدیو شنیده می‌شه (فارسی راست به چپ، انگلیسی چپ به راست)، با سبک تأییدشده. موشن‌گرافیک: اول یک طرح با فریم‌های ثابت رو تأیید می‌کنی؛ فقط بعدش ساخته می‌شه.",
          "Subtitles: the language is heard from the video (Farsi right to left, English left to right), in the approved style. Motion graphics: you approve a plan with still frames first; only then is it rendered."
        )}
      </p>
      {error && <div className={s.error}>{error}</div>}
      {stages.includes("graphics") && <GraphicsTemplates value={look} onChange={setLook} disabled={!!busy} />}
      {stages.includes("subtitles") && <SubtitleSettings project={project} reload={reload} />}
    </div>
  );
}

// The look of a graphics project, changeable while a version waits for review: saved for later versions, and
// «plan again» makes a fresh plan in the new look to approve (nothing is rendered before that).
function GraphicsLook({ project, reload }) {
  const saved = ((project.settings || {}).graphics || {}).template || "canvas";
  const [look, setLook] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/projects/${project.id}/graphics-template`, { method: "POST", body: { template: look, remake: true } });
      await reload();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  return (
    <div className={s.card}>
      <h2 className={s.h2}>
        <Sparkles size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("قالب موشن‌گرافیک", "Motion graphics template")}
      </h2>
      <GraphicsTemplates value={look} onChange={setLook} disabled={busy} />
      {error && <div className={s.error}>{error}</div>}
      {look !== saved && (
        <Button type="button" onClick={go} disabled={busy}>
          {busy ? L("در حال شروع…", "Starting…") : L("طرح تازه با این قالب", "New plan in this template")}
        </Button>
      )}
      <p className={s.muted} style={{ fontSize: 13 }}>{L("یک طرح تازه با فریم‌های ثابت در قالب جدید ساخته می‌شه که اول تأییدش می‌کنی؛ اصلاحیه‌های این نسخه رو جداگانه بفرست.", "A fresh plan with still frames is made in the new template for you to approve first; send this version's corrections separately.")}</p>
    </div>
  );
}

function PlanView({ r }) {
  return (
    <div className={s.card}>
      <h2 className={s.h2}>{L("طرح", "The plan")}</h2>
      <p className={s.muted}>{L("گرافیک‌ها کجا روی ویدیو می‌آن و چه چیزی نشون داده می‌شه، هر کدوم روی کلمه‌ای که اسمش رو می‌بره. حباب گرد گوینده رو روی صفحه نگه می‌داره.", "Where the graphics cover the video and what appears, each on the word that names it. The round bubble keeps the speaker on screen.")}</p>
      <div className={s.stills}>
        {(r.stills || []).map((x) => (
          <a key={x.id} href={`https://drive.google.com/file/d/${x.id}/view`} target="_blank" rel="noreferrer">
            <img src={`https://drive.google.com/thumbnail?id=${x.id}&sz=w600`} alt={L(`گرافیک در ${fmt(x.t)}`, `Graphics at ${fmt(x.t)}`)} loading="lazy" />
            <span>{fmt(x.t)}</span>
          </a>
        ))}
      </div>
      <ul className={s.list}>
        {(r.plan || []).map((w, i) => (
          <li key={i}>
            <b>
              {fmt(w.start)}–{fmt(w.end)}
            </b>{" "}
            {w.overlay ? L("(روی ویدیو) ", "(over the video) ") : ""}
            <bdi>
              <Mixed text={w.items.join(" → ")} />
            </bdi>
          </li>
        ))}
      </ul>
      {(r.pictures || []).length > 0 && (
        <p className={s.muted} style={{ fontSize: 13 }}>
          {L("عکس‌های این ویدیو (از روی حرف‌های خودت ساخته شدن، به‌جای اشیای ثابت قالب): ", "This video's pictures (drawn from what is said, in place of the template's stock objects): ")}
          <bdi>{r.pictures.map((p) => p.subject).join(" · ")}</bdi>
        </p>
      )}
      {(r.pictures_failed || []).length > 0 && (
        <p className={s.muted} style={{ fontSize: 13 }}>
          {L(`${r.pictures_failed.length} عکس ساخته نشد؛ اون صحنه‌ها با شیء خود قالب موندن.`, `${r.pictures_failed.length} picture(s) could not be drawn; those scenes kept the template's own object.`)}
        </p>
      )}
    </div>
  );
}

function Spelling({ sp }) {
  const changes = (sp && sp.changes) || [];
  const kept = (sp && sp.kept) || [];
  if (!changes.length && !kept.length) return null;
  return (
    <Fold title={L("املای درست‌شده در زیرنویس", "Spelling fixed in the subtitles")} count={changes.length}>
      <ul className={s.list}>
        {changes.map((c, i) => (
          <li key={i}>
            <b>{fmt(c.at)}</b> <span dir="auto">{c.before}</span> → <span dir="auto">{c.after}</span> <span className={s.muted} dir="auto">({c.why})</span>
          </li>
        ))}
        {kept.map((c, i) => (
          <li key={"k" + i} className={s.muted}>
            {L(`خط ${c.line}: همون‌طور که شنیده شد ماند (تغییر پیشنهادی بیشتر از املا بود)`, `line ${c.line}: kept as heard (the proposed change was more than spelling)`)}
          </li>
        ))}
      </ul>
    </Fold>
  );
}

// Screenshots on a correction: shrunk here to 1600 px JPEG, stored with the correction; the worker
// reads the player's time and what is wrong from them (english-sugimotovisa scripts/correction_shots.py).
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => bad(new Error(L("این فایل تصویر نیست", "this file is not a picture")));
      i.src = url;
    });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const shotUrl = (projectId, path) => `/api/editing/projects/${projectId}/shots/${String(path).replace(/^shots\//, "")}`;

function Shots({ projectId, paths }) {
  if (!paths || !paths.length) return null;
  return (
    <span className={s.shotRow}>
      {paths.map((p) => (
        <a key={p} href={shotUrl(projectId, p)} target="_blank" rel="noreferrer">
          <img src={shotUrl(projectId, p)} alt={L("اسکرین‌شات", "Screenshot")} loading="lazy" />
        </a>
      ))}
    </span>
  );
}

function CorrectionForm({ project, run, busy, act, general = false }) {
  const [out, setOut] = useState("");
  const [note, setNote] = useState("");
  const [shots, setShots] = useState([]);
  const [err, setErr] = useState("");
  const add = async (files) => {
    setErr("");
    try {
      const next = [...shots];
      for (const f of files) {
        if (next.length >= 3) break;
        next.push(await shrink(f));
      }
      setShots(next);
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <form
      className={s.corrForm}
      onSubmit={(e) => {
        e.preventDefault();
        act("add", async () => {
          await api(`/projects/${project.id}/corrections`, { method: "POST", body: { run_id: run.id, out: general ? "" : out, note, images: shots, general } });
          setOut("");
          setNote("");
          setShots([]);
        });
      }}
    >
      {general ? (
        <textarea
          id="corr-general"
          className={s.textarea}
          rows={3}
          dir="auto"
          placeholder={L("هر چیزی دربارهٔ کل ویدیو: زیرنویس‌ها خیلی ریزن، مکث‌ها عجولانه‌ست، گرافیک‌ها خیلی شلوغن…", "Anything about the whole video: the subtitles are too small, the pauses feel rushed, the graphics are too busy…")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required={!shots.length}
          aria-label={L("یادداشت روی کل ویدیو", "Note on the whole video")}
        />
      ) : (
        <div className={s.row}>
          <input id="corr-out" data-no-voice className={s.input} style={{ width: 90 }} placeholder="1:49" value={out} onChange={(e) => setOut(e.target.value)} required={!shots.length} aria-label={L("ثانیه در ویدیوی جدید", "Second in the new video")} />
          <input id="corr-note" className={`${s.input} ${s.grow}`} placeholder={L("دو بار گفتمش", "I said it twice")} value={note} onChange={(e) => setNote(e.target.value)} required={!shots.length} aria-label={L("چه چیزی ایراد داره", "What is wrong")} />
        </div>
      )}
      <div className={s.row}>
        <label className={`${s.btn} ${s.shotBtn}`} aria-disabled={shots.length >= 3}>
          <ImagePlus size={16} aria-hidden /> {shots.length ? L(`اسکرین‌شات (${shots.length}/3)`, `Screenshot (${shots.length}/3)`) : L("افزودن اسکرین‌شات", "Add screenshot")}
          <input type="file" accept="image/*" multiple hidden disabled={shots.length >= 3} onChange={(e) => add([...e.target.files]).then(() => (e.target.value = ""))} />
        </label>
        <MicButton className={s.btn} onText={(t) => setNote((n) => (n.trim() ? n.trimEnd() + " " + t : t))} />
        {shots.map((u, i) => (
          <span key={i} className={s.shotThumb}>
            <img src={u} alt={L(`اسکرین‌شات ${i + 1}`, `Screenshot ${i + 1}`)} />
            <button type="button" aria-label={L("حذف این اسکرین‌شات", "Remove this screenshot")} onClick={() => setShots(shots.filter((_, j) => j !== i))}>
              <X size={12} />
            </button>
          </span>
        ))}
        <button className={`${s.btn} ${s.grow}`} style={{ flexGrow: 0 }} disabled={!!busy}>
          {L("افزودن", "Add")}
        </button>
      </div>
      {!general && shots.length > 0 && !out.trim() && <p className={s.muted}>{L("زمانی نوشته نشده: از پخش‌کنندهٔ توی اسکرین‌شات خونده می‌شه.", "No time written: it is read from the player in the screenshot.")}</p>}
      {err && <div className={s.error}>{err}</div>}
    </form>
  );
}

function CutTable({ rows }) {
  const [showPauses, setShowPauses] = useState(false);
  const retakes = rows.filter((r) => r.type === "retake");
  const pauses = rows.filter((r) => r.type !== "retake");
  const list = showPauses ? rows : retakes;
  return (
    <Fold
      title={L("چه چیزهایی حذف شد", "What was removed")}
      count={retakes.length}
      extra={
        <button className={s.linkBtn} onClick={() => setShowPauses(!showPauses)}>
          {showPauses ? L("پنهان کردن مکث‌ها", "Hide pauses") : L(`نمایش ${pauses.length} مکث کوتاه‌شده`, `Show ${pauses.length} shortened pauses`)}
        </button>
      }
    >
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>{L("زمان (ویدیوی جدید)", "At (new video)")}</th>
              <th>{L("نوع", "Type")}</th>
              <th>{L("منبع", "Source")}</th>
              <th>{L("حذف‌شده", "Removed")}</th>
              <th>{L("چرا", "Why")}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.n} className={r.type === "retake" ? s.retake : ""}>
                <td>{r.out !== null && r.out !== undefined ? fmt(r.out) : ""}</td>
                <td>{r.type === "retake" ? L("برداشت تکراری", "Retake") : L("مکث", "Pause")}</td>
                <td>
                  {fmt(r.start)}–{fmt(r.end)}
                </td>
                <td>{L(`${r.removed.toFixed(1)} ث`, `${r.removed.toFixed(1)} s`)}</td>
                <td dir="auto">
                  <Mixed text={r.reason} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Fold>
  );
}

// What the worker checked before review (english-sugimotovisa, scripts/rough_cut_qa.py): moments to
// look at, never changes to the cut.
function Checks({ qa, lessons, me }) {
  const flags = (qa && qa.flags) || [];
  const av = (qa && qa.av) || {};
  return (
    <div className={s.card}>
      <h2 className={s.h2}>{L("بررسی‌شده پیش از بازبینی", "Checked before review")}</h2>
      {qa && qa.error ? (
        <p className={s.muted}>{L("بررسی‌ها اجرا نشدند:", "The checks did not run:")} {qa.error}</p>
      ) : flags.length ? (
        <>
          <p className={s.muted}>{L("اول این لحظه‌ها رو ببین:", "Watch these moments first:")}</p>
          <ul className={s.flags}>
            {flags.map((f, i) => (
              <li key={i}>
                <b>{f.kind === "av" ? L("کل ویدیو", "whole") : fmt(f.out)}</b>
                <span dir="auto">
                  <Mixed text={f.text} />
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className={s.muted}>{L("نه پرش تصویری هست، نه کلمه‌ای که سر یک اتصال دو بار گفته شده باشه.", "No flash cuts and no word said twice across a join.")}</p>
      )}
      {av.verdict && (
        <p className={s.muted}>
          {L("لب و صدا:", "Lips and sound:")} <bdi>{av.verdict}</bdi>.
        </p>
      )}
      {lessons && (lessons.lessons || []).length > 0 && (
        <p className={s.muted}>
          {lessons.lessons.length === 1
            ? L("از این اصلاحیه‌ها یک تغییر قانون پیشنهاد شد.", "One rule change was proposed from these corrections.")
            : L(`از این اصلاحیه‌ها ${lessons.lessons.length} تغییر قانون پیشنهاد شد.`, `${lessons.lessons.length} rule changes were proposed from these corrections.`)}{" "}
          {me.role === "admin" ? <Link href="/editing/lessons">{L("در درس‌ها تصمیم بگیر", "Decide in Lessons")}</Link> : L("حامد تصمیم می‌گیره قوانین عوض بشن یا نه.", "Hamed decides whether the rules change.")}
        </p>
      )}
      {me.role === "admin" && lessons && lessons.error && <p className={s.muted}>{L("درس‌ها اجرا نشدند:", "Lessons did not run:")} {lessons.error}</p>}
      {me.role === "admin" && lessons && (lessons.no_rule || []).length > 0 && (
        <details>
          <summary className={s.muted} style={{ cursor: "pointer" }}>
            {L("اصلاحیه‌هایی که تغییر قانون لازم نداشتند", "Corrections that did not need a rule change")}
          </summary>
          <ul className={s.list}>
            {lessons.no_rule.map((n, i) => (
              <li key={i} dir="auto">
                <Mixed text={n.why} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// Every subtitle line of a subtitles version with its time (Hamed, 27 Oct 2026: "an editor for
// transcripts"). While the version is reviewed, a line can be typed over: each changed line becomes
// a correction that the worker writes exactly as typed, no model in between; the next version is
// made with "Apply corrections" as usual. Lines are never added or removed: each one is a stretch
// of speech with its own time.
const flat = (t) => String(t || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();

function SubtitleEditor({ project, run, editable, corrections, busy, act }) {
  const [lines, setLines] = useState(null);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState({});
  const [find, setFind] = useState("");
  useEffect(() => {
    let live = true;
    api(`/projects/${project.id}/subtitles?run=${run.id}`)
      .then((x) => live && setLines(x.lines || []))
      .catch((e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [project.id, run.id]);
  // the text a line has now: its open edit, else the version's own
  const pending = {};
  for (const c of corrections || []) if (c.line) pending[c.line] = c.text;
  const current = (l) => (pending[l.n] !== undefined ? pending[l.n] : l.text);
  const value = (l) => (draft[l.n] !== undefined ? draft[l.n] : current(l));
  const changed = (lines || []).filter((l) => draft[l.n] !== undefined && flat(draft[l.n]) !== flat(current(l)));
  const dir = (run.result && run.result.language) === "en" ? "ltr" : "rtl";
  const q = flat(find).toLowerCase();
  const shown = (lines || []).filter((l) => !q || flat(value(l)).toLowerCase().includes(q) || fmt(l.start).startsWith(q));
  if (err) return <div className={s.error}>{err}</div>;
  if (!lines) return <p className={s.muted}>{L("در حال خوندن متن زیرنویس…", "Reading the subtitle text…")}</p>;
  if (!lines.length) return <p className={s.muted}>{L("متن زیرنویس این نسخه پیدا نشد.", "This version's subtitle text was not found.")}</p>;
  const save = () =>
    act("lines", async () => {
      await api(`/projects/${project.id}/subtitles`, { method: "POST", body: { run_id: run.id, edits: changed.map((l) => ({ line: l.n, text: draft[l.n] })) } });
      setDraft({});
    });
  return (
    <div className={s.subEditor}>
      <p className={s.muted}>
        {editable
          ? L("هر جمله رو همون‌جا درست کن (املا، کلمه‌ای که اشتباه شنیده شده). جمله‌های عوض‌شده به اصلاحیه‌ها اضافه می‌شن و در نسخهٔ بعد دقیقاً همون‌طور که نوشتی می‌آن؛ زمان کلمه‌ها خودش جابه‌جا می‌شه.", "Fix any line right here (spelling, a word heard wrong). Changed lines go into the corrections and the next version shows them exactly as you typed; the word timing follows by itself.")
          : L("متن زیرنویس این نسخه. فقط نسخه‌ای که در حال بازبینیه قابل ویرایشه.", "The subtitle text of this version. Only the version under review can be edited.")}
      </p>
      {lines.length > 8 && (
        <input data-no-voice className={s.input} placeholder={L("جستجو در متن یا زمان (1:20)", "Search the text or a time (1:20)")} value={find} onChange={(e) => setFind(e.target.value)} aria-label={L("جستجو در زیرنویس", "Search the subtitles")} />
      )}
      <ol className={s.subLines}>
        {shown.map((l) => {
          const edited = pending[l.n] !== undefined;
          const dirty = draft[l.n] !== undefined && flat(draft[l.n]) !== flat(current(l));
          return (
            <li key={l.n} className={dirty ? s.subDirty : edited ? s.subEdited : ""}>
              <span className={s.subTime}>{fmt(l.start)}</span>
              {editable ? (
                <textarea
                  className={s.textarea}
                  data-no-copy
                  dir={dir}
                  rows={Math.min(6, Math.max(2, Math.ceil(value(l).length / 30)))}
                  value={value(l)}
                  onChange={(e) => setDraft({ ...draft, [l.n]: e.target.value.replace(/\n/g, " ") })}
                  aria-label={L(`جملهٔ ${l.n}`, `Line ${l.n}`)}
                />
              ) : (
                <span dir={dir} className={s.subText}>{value(l)}</span>
              )}
              {edited && !dirty && (
                <span className={s.muted} style={{ fontSize: 12 }}>
                  {L("قبلاً: ", "was: ")}
                  <bdi>{flat(l.text)}</bdi>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {editable && (
        <div className={s.row}>
          <button className={`${s.btn} ${s.primary}`} disabled={!!busy || !changed.length} onClick={save}>
            {busy === "lines" ? L("در حال ذخیره…", "Saving…") : changed.length ? L(`ذخیرهٔ ${changed.length} جمله`, `Save ${changed.length} line${changed.length > 1 ? "s" : ""}`) : L("جمله‌ای عوض نشده", "No line changed")}
          </button>
          {changed.length > 0 && (
            <button className={s.linkBtn} disabled={!!busy} onClick={() => setDraft({})}>
              {L("برگردوندن", "Undo changes")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Going back (Hamed, Dec 23 2026: «تو هر مرحله امکان بازگشت به مرحلهٔ قبلی و شروع از ورژن قبلی رو همیشه بذار»):
// any version that reached review can be taken back to editing, and any approved cut, dub, twin or subtitles
// version can be continued from (lib/editing/projects.js reopen, continueFrom). Not while a version is made.
const REOPEN = ["cut", "dub", "twin", "subtitles", "graphics"];
const CONTINUE = ["cut", "dub", "twin", "subtitles"];
function reopenTarget(runs, run, latest) {
  if (!run || !run.result || !REOPEN.includes(stageOf(run))) return false;
  if (latest && ACTIVE.includes(latest.status)) return false;
  if (latest && latest.id === run.id && run.status === "review") return false;
  return run.step === "plan" ? run.status === "review" : ["approved", "review"].includes(run.status);
}
function continueTarget(run, latest) {
  if (!run || run.status !== "approved" || !run.delivery || !CONTINUE.includes(stageOf(run))) return false;
  return !!latest && latest.id !== run.id && !ACTIVE.includes(latest.status);
}

function RunView({ run, project, isLatest, corrections, canApprove, me, reload, reopenable, continuable, laterSteps }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [reopenAsk, setReopenAsk] = useState(false);
  const [continueAsk, setContinueAsk] = useState(false);
  const r = run.result || {};
  const act = async (name, fn) => {
    setBusy(name);
    setError("");
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  };
  const reviewing = isLatest && run.status === "review";
  // a subtitles version, or a cut made with its subtitles (one review for both)
  const hasLines = stageOf(run) === "subtitles" || !!(run.result && run.result.with_subtitles);
  return (
    <>
      <div className={s.card}>
        <div className={s.row}>
          <h2 className={`${s.h2} ${s.grow}`}>
            {runName(run)} <Pill status={run.status} label={statusLabel(run)} />
          </h2>
          <span className={s.muted}>{L("شروع:", "started")} {when(run.created_at)}</span>
        </div>
        {run.stage_note && ACTIVE.includes(run.status) && <p className={s.muted}>
            <bdi>{run.stage_note}…</bdi> {L("این صفحه خودش به‌روز می‌شه.", "This page updates by itself.")}
          </p>}
        {run.corrections && run.corrections.length > 0 && (
          <div>
            <p className={s.muted}>{L("ساخته‌شده از این اصلاحیه‌ها روی نسخهٔ قبل:", "Made from these corrections on the version before:")}</p>
            <ul className={s.list}>
              {run.corrections.map((c) => (
                <li key={c.id}>
                  {c.general ? L("کل ویدیو", "Whole video") : c.out}
                  {c.time_from_screenshot ? L(" (خوانده‌شده از اسکرین‌شات)", " (read from the screenshot)") : ""}:{" "}
                  <bdi>
                    <Mixed text={c.note} />
                  </bdi> <Shots projectId={project.id} paths={c.images} />
                </li>
              ))}
            </ul>
            {(run.corrections_unplaced || []).length > 0 && (
              <p className={s.muted}>
                {L("کنار گذاشته شد، زمانی خونده نشد:", "Left out, no time could be read:")} <bdi>{run.corrections_unplaced.map((c) => c.note).join(" · ")}</bdi>
              </p>
            )}
          </div>
        )}
        {(run.subtitle_edits || []).length > 0 && (
          <p className={s.muted}>
            {L(`${run.subtitle_edits.length} جملهٔ زیرنویس که تیم نوشته، دقیقاً همون‌طور اومده.`, `${run.subtitle_edits.length} subtitle line${run.subtitle_edits.length > 1 ? "s" : ""} typed by the team, written exactly as typed.`)}
          </p>
        )}
        {run.result && run.result.with_subtitles && stageOf(run) === "cut" && (
          <p className={s.muted}>
            {L("برش و زیرنویس با هم: پیش‌نمایش زیرنویس داره و جمله‌هاش پایین‌تر قابل ویرایشن. با تأیید، هم فایل برش (بدون زیرنویس، برای موشن‌گرافیک) و هم فایل با زیرنویس با کیفیت کامل می‌رن توی Drive.", "Cut and subtitles together: the preview has the subtitles and their lines can be edited below. On approval both the cut (without subtitles, for motion graphics) and the subtitled file go to Drive at full quality.")}
          </p>
        )}
        {run.hand && (
          <p className={s.muted}>
            {L(
              `ساخته‌شده با دست در ویرایشگر، از نسخهٔ ${run.version - 1}: ${run.hand.pieces.length} تکه${run.hand.overlays.length ? `، ${run.hand.overlays.length} تصویر روی ویدیو` : ""}.`,
              `Made by hand in the editor from version ${run.version - 1}: ${run.hand.pieces.length} piece${run.hand.pieces.length > 1 ? "s" : ""}${run.hand.overlays.length ? `, ${run.hand.overlays.length} picture${run.hand.overlays.length > 1 ? "s" : ""} over the video` : ""}.`
            )}
          </p>
        )}
        {run.error && run.status === "failed" ? (
          <div className={s.error} dir={uiDir()}>
            <b>{run.stopped_at ? L(`در مرحلهٔ «${STOP_STEP_FA[run.stopped_at] || run.stopped_at}» متوقف شد.`, `Stopped while ${run.stopped_at}.`) : L("متوقف شد.", "Stopped.")}</b>{" "}
            {L("دلیل: ", "Why: ")}
            <bdi>{reasonText(run.error)}</bdi>
            {(run.kept || []).length > 0 && (
              <div style={{ marginTop: 6 }}>
                {L(
                  `کارهای انجام‌شده نگه داشته شد (${run.kept.map((k) => KEPT_FA[k] || k).join("، ")})؛ «ادامه» از همون‌جا ادامه می‌ده و اونها رو دوباره انجام نمی‌ده.`,
                  `What was finished is kept (${run.kept.join(", ")}); Continue picks up from there and does not do it again.`
                )}
              </div>
            )}
          </div>
        ) : (
          run.error && <div className={s.error}>{run.error}</div>
        )}
        {me.role === "admin" && run.log_tail && <pre className={s.pre}>{run.log_tail}</pre>}
        {me.role === "admin" && run.log_url && (
          <a className={s.muted} href={run.log_url} target="_blank" rel="noreferrer">
            {L("لاگ ورکر در GitHub", "Worker log on GitHub")}
          </a>
        )}
        {isLatest && run.status === "failed" && (
          <div>
            <button className={s.btn} disabled={!!busy} onClick={() => act("retry", () => api(`/projects/${project.id}/rerun`, { method: "POST", body: { run_id: run.id } }))}>
              {L("ادامه از همون‌جا", "Continue from where it stopped")}
            </button>
          </div>
        )}
        {run.status === "approved" && run.delivery && (
          <div className={s.ok}>
            {L("تأیید شد. فایل با کیفیت کامل در Drive است:", "Approved. The full-quality file is in Drive:")}{" "}
            <a href={run.delivery.view} target="_blank" rel="noreferrer">
              {L("باز کردن ویدیو", "open the video")}
            </a>{" "}
            ·{" "}
            <a href={run.delivery.folder} target="_blank" rel="noreferrer">
              {L("باز کردن پوشه", "open the folder")}
            </a>
          </div>
        )}
        {run.approve_on_review && ACTIVE.includes(run.status) && run.status !== "delivering" && (
          <p className={s.muted}>{L("با «ساخت و تأیید» در ویرایشگر ساخته شده: همین که آماده بشه خودش تأیید می‌شه و فایل با کیفیت کامل می‌ره توی Drive.", "Made with «Make and approve» in the editor: it is approved as soon as it is ready and its full-quality file goes to Drive.")}</p>
        )}
        {(reopenable || continuable) && !reopenAsk && !continueAsk && (
          <div className={s.row}>
            {continuable && (
              <button className={s.btn} disabled={!!busy} onClick={() => setContinueAsk(true)}>
                {L("ادامهٔ کار از این نسخه", "Continue from this version")}
              </button>
            )}
            {reopenable && (
              <button className={s.btn} disabled={!!busy} onClick={() => setReopenAsk(true)}>
                <Scissors size={16} aria-hidden style={{ verticalAlign: "-3px" }} /> {isLatest ? L("برگشت به ادیت", "Back to editing") : L("برگشت به ادیت روی این نسخه", "Back to editing this version")}
              </button>
            )}
          </div>
        )}
        {continueAsk && (
          <div className={s.row}>
            <span className={s.grow}>
              {trackOf(run) === "base"
                ? L(`کار پروژه از ${runName(run)} ادامه پیدا کنه؟ این نسخه همون‌طور تأییدشده می‌مونه و «مرحلهٔ بعد» دوباره زیرنویس و موشن‌گرافیک رو از روی همین فایل پیشنهاد می‌ده. هر چیزی که بعدش ساخته شده توی تاریخچه و Drive می‌مونه.`, `Continue the project from ${runName(run)}? It stays approved as it is, and «Next step» offers subtitles and motion graphics again, made from this file. Everything made after it stays in the history and in Drive.`)
                : L(`${runName(run)} نسخهٔ فعلی این مرحله بشه؟ همون‌طور تأییدشده می‌مونه؛ نسخه‌های بعدش توی تاریخچه و Drive می‌مونن.`, `Make ${runName(run)} this step's current version? It stays approved as it is; the versions after it stay in the history and in Drive.`)}
            </span>
            <button className={`${s.btn} ${s.primary}`} disabled={!!busy} onClick={() => act("continue", () => api(`/projects/${project.id}/continue`, { method: "POST", body: { run_id: run.id } }).then(() => setContinueAsk(false)))}>
              {L("بله، از این نسخه ادامه بده", "Yes, continue from it")}
            </button>
            <button className={s.btn} onClick={() => setContinueAsk(false)}>
              {L("انصراف", "Cancel")}
            </button>
          </div>
        )}
        {reopenAsk && (
          <div className={s.row}>
            <span className={s.grow}>
              {run.status === "approved"
                ? L("این نسخه دوباره برای ادیت باز بشه؟ تأییدش برداشته می‌شه و بعد می‌تونی اصلاحیه بنویسی یا با دست ویرایشش کنی؛ آخرش دوباره باید تأیید بشه. فایل تأییدشده در Drive سر جاش می‌مونه.", "Take this version back to editing? Its approval is removed, then you can write corrections or edit it by hand, and it is approved again at the end. The approved file stays in Drive.")
                : L("کار روی این نسخه دوباره شروع بشه؟ می‌شه نسخهٔ فعلی پروژه؛ اصلاحیه بنویس، با دست ویرایشش کن یا تأییدش کن.", "Work on this version again? It becomes the project's current version: write corrections, edit it by hand or approve it.")}
              {!isLatest ? " " + L("نسخه‌ای که الان روش کار می‌شد توی تاریخچه می‌مونه.", "The version being worked on now stays in the history.") : ""}
              {laterSteps ? " " + L("زیرنویس یا موشن‌گرافیکی که بعد از این نسخه ساخته شده، بعد از تأیید دوباره از نو ساخته می‌شه.", "Subtitles or motion graphics made after this version are made again once it is approved again.") : ""}
            </span>
            <button className={`${s.btn} ${s.primary}`} disabled={!!busy} onClick={() => act("reopen", () => api(`/projects/${project.id}/reopen`, { method: "POST", body: { run_id: run.id } }).then(() => setReopenAsk(false)))}>
              {L("بله، برگرد به ادیت", "Yes, back to editing")}
            </button>
            <button className={s.btn} onClick={() => setReopenAsk(false)}>
              {L("انصراف", "Cancel")}
            </button>
          </div>
        )}
        {run.reopened && run.status === "review" && (
          <p className={s.muted}>{run.reopened.approval ? L("این نسخه تأیید شده بود و برای ادیت دوباره باز شد.", "This version had been approved and was taken back to editing.") : L("این نسخه برای ادیت دوباره باز شد.", "This version was taken back to editing.")}</p>
        )}
      </div>

      {run.result && (
        <div className={s.split}>
          {r.step === "plan" ? (
            <PlanView r={r} />
          ) : (
          <div className={s.card}>
            {r.preview ? (
              <DriveVideo key={r.preview.id} className={`${s.player} ${project.kind === "reel" ? "" : s.playerWide}`} id={r.preview.id} embed={r.preview.embed} title={L(`پیش‌نمایش نسخهٔ ${run.version}`, `Preview of version ${run.version}`)} />
            ) : (
              <p className={s.muted}>{r.note || L("این نسخه پیش‌نمایش نداره.", "No preview for this version.")}</p>
            )}
            <div className={s.stats}>
              {stageOf(run) === "cut" ? (
                <>
                  <div>
                    <b>{fmt(r.source && r.source.duration)}</b>
                    <span className={s.muted}>{L("خام", "raw")}</span>
                  </div>
                  <div>
                    <b>{fmt(r.output_s)}</b>
                    <span className={s.muted}>{L("بعد از برش", "after the cut")}</span>
                  </div>
                  <div>
                    <b>{(r.cut_rows || []).filter((x) => x.type === "retake").length}</b>
                    <span className={s.muted}>{L("برداشت حذف‌شده", "takes removed")}</span>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <b>{fmt(r.output_s)}</b>
                    <span className={s.muted}>{L("مدت", "long")}</span>
                  </div>
                  {stageOf(run) === "dub" && r.from && (
                    <div>
                      <b>{LANG[r.from] ? L(LANG[r.from]) : r.from}</b>
                      <span className={s.muted}>{L("از", "from")}</span>
                    </div>
                  )}
                  {r.language && (
                    <div>
                      <b>{LANG[r.language] ? L(LANG[r.language]) : r.language}</b>
                      <span className={s.muted}>{r.detected ? L("شنیده‌شده در ویدیو", "heard in the video") : L("زبان", "language")}</span>
                    </div>
                  )}
                </>
              )}
            </div>
            {r.preview && (
              <a className={s.muted} href={r.preview.view} target="_blank" rel="noreferrer">
                {L("باز کردن پیش‌نمایش در Drive", "Open the preview in Drive")}
              </a>
            )}
          </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
            {r.spelling && <Spelling sp={r.spelling} />}
            {stageOf(run) === "dub" && <DubDetails r={r} run={run} />}
            {stageOf(run) === "twin" && <TwinDetails key={run.id} r={r} run={run} project={project} isLatest={isLatest} reload={reload} />}
            {(r.qa || r.lessons) && <Checks qa={r.qa} lessons={r.lessons} me={me} />}
            {r.judgement_calls && r.judgement_calls.length > 0 && (
              <Fold title={L("تصمیم‌هایی که باید بررسی بشن", "Judgement calls to check")} count={r.judgement_calls.length}>
                <ul className={s.list}>
                  {r.judgement_calls.map((j, i) => (
                    <li key={i} dir="auto">
                      <Mixed text={j} />
                    </li>
                  ))}
                </ul>
              </Fold>
            )}

            {stageOf(run) === "subtitles" && run.auto_approve && !run.reopened && (
              <p className={s.muted}>
                {L("زیرنویس بدون بازبینی جدا نهایی می‌شه: پیش‌نمایش، فایل با کیفیت کامل و تأیید، همه در همین یک مرحله. اگه جایی رو خواستی عوض کنی، «ویرایش با دست» روی برش رو باز کن؛ زیرنویس هم همون‌جاست.", "Subtitles are finished without a review of their own: preview, full-quality file and approval in this one step. To change anything, open «Edit by hand» on the cut; the subtitles are there too.")}
              </p>
            )}
            {r.subtitles_error && (
              <p className={s.error}>
                {L("زیرنویس همراه این برش ساخته نشد؛ برش رو مثل همیشه بررسی کن، بعد از تأیید زیرنویس جدا ساخته می‌شه. دلیل: ", "The subtitles could not be made with this cut; review the cut as usual, and the subtitles step is offered once it is approved. Why: ")}
                <bdi>{r.subtitles_error}</bdi>
              </p>
            )}
            {hasLines && reviewing && <SubtitleSettings project={project} reload={reload} remake />}
            {stageOf(run) === "graphics" && reviewing && <GraphicsLook project={project} reload={reload} />}
            {hasLines && ACTIVE.indexOf(run.status) < 0 && run.status !== "failed" && (
              reviewing ? (
                <div className={s.card}>
                  <h2 className={s.h2}>
                    <Subtitles size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("ویرایش متن زیرنویس", "Edit the subtitle text")}
                  </h2>
                  <SubtitleEditor project={project} run={run} editable corrections={corrections} busy={busy} act={act} />
                  {run.hand && corrections.some((c) => c.line) && (
                    // a hand version has no written corrections: its typed lines make the same edit again with them
                    <div className={s.row}>
                      <button className={`${s.btn} ${s.primary}`} disabled={!!busy} onClick={() => act("rerun", () => api(`/projects/${project.id}/rerun`, { method: "POST", body: { run_id: run.id } }))}>
                        {busy === "rerun" ? L("در حال شروع…", "Starting…") : L(`ساخت نسخهٔ ${run.version + 1} با این جمله‌ها`, `Make version ${run.version + 1} with these lines`)}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <Fold title={L("متن زیرنویس", "Subtitle text")}>
                  <SubtitleEditor project={project} run={run} editable={false} corrections={[]} busy={busy} act={act} />
                </Fold>
              )
            )}

            {isLatest && ["review", "approved"].includes(run.status) && stageOf(run) === "cut" && r.preview && (
              <div className={s.card}>
                <h2 className={s.h2}>
                  <Scissors size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("ویرایش با دست", "Edit by hand")}
                </h2>
                <p className={s.muted}>
                  {run.hand
                    ? L("این نسخه با دست ساخته شده. برای تغییرش دوباره ویرایشگر رو باز کن؛ اصلاحیهٔ نوشتاری برش اتوماتیک رو از اول می‌سازه و کار دستی از بین می‌ره.", "This version was made by hand. Open the editor again to change it; a written correction would make the automatic cut again and lose the hand edits.")
                    : L("مثل CapCut: روی کل فیلم اصلی باز می‌شه و تکه‌ها همون برش اتوماتیک‌اند؛ لبهٔ تکه رو بکش تا چیزی که زیادی بریده شده برگرده. برش، جابه‌جایی، سرعت و تصویر روی ویدیو. نتیجه نسخهٔ بعدیه، با کیفیت کامل از فیلم اصلی.", "Like CapCut: it opens on the whole original footage with the automatic cut as clips; drag a clip's edge to bring back what was cut too much. Split, move clips, speed and pictures over the video. The result is the next version, at full quality from the original footage.")}
                </p>
                <SavedEdit projectId={project.id} runId={run.id} />
                <div className={s.row}>
                  <Link className={`${s.btn} ${s.primary}`} href={`/editing/p/${project.id}/edit`}>
                    {L("باز کردن ویرایشگر", "Open the editor")}
                  </Link>
                </div>
              </div>
            )}

            {reviewing && !run.hand && stageOf(run) !== "twin" && (
              <div className={s.card}>
                <h2 className={s.h2}>{L("اصلاحیه‌ها", "Corrections")}</h2>
                <p className={s.muted}>
                  {r.step === "plan"
                    ? L("طرح و فریم‌های ثابت رو ببین. برای هر چیزی که باید عوض بشه، ثانیه و چیزی که اونجا می‌خوای رو بگو یا بنویس؛ طرح جدیدی کشیده می‌شه.", "Look at the plan and the stills. For anything to change, say or write the second and what you want there; a new plan is drawn.")
                    : L("پیش‌نمایش رو ببین. برای هر ایرادی، ثانیه در ویدیوی جدید و ایرادش رو بگو یا بنویس، همون‌طور که به حامد می‌گفتی.", "Watch the preview. For anything wrong, say or write the second in the new video and what is wrong, as you would tell Hamed.")}
                </p>
                <VoiceCorrections project={project} run={run} disabled={!!busy} onAdded={reload} />
                {corrections.length > 0 && (
                  <ul className={s.list}>
                    {corrections.map((c) => (
                      <li key={c.id}>
                        <b>{c.general ? L("کل ویدیو", "Whole video") : c.out || L("زمان از اسکرین‌شات", "time from screenshot")}</b>{" "}
                        <bdi>
                          <Mixed text={c.note} />
                        </bdi> <Shots projectId={project.id} paths={c.images} />{" "}
                        <button className={`${s.linkBtn} ${s.danger}`} disabled={!!busy} onClick={() => act("del", () => api(`/projects/${project.id}/corrections?run_id=${run.id}&cid=${c.id}`, { method: "DELETE" }))}>
                          {L("حذف", "remove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <CorrectionForm project={project} run={run} busy={busy} act={act} />
                <div className={s.generalBox}>
                  <h3 className={s.h3}>{L("یادداشت‌های کلی", "General notes")}</h3>
                  <p className={s.muted}>{L("برای ایرادهایی که در کل ویدیو هست، نه در یک ثانیهٔ خاص.", "For problems across the whole video, not at one second.")}</p>
                  <CorrectionForm project={project} run={run} busy={busy} act={act} general />
                </div>
                <div className={s.row}>
                  <button className={`${s.btn} ${s.primary}`} disabled={!!busy || !corrections.length} onClick={() => act("rerun", () => api(`/projects/${project.id}/rerun`, { method: "POST", body: { run_id: run.id } }))}>
                    {busy === "rerun"
                      ? L("در حال شروع…", "Starting…")
                      : r.step === "plan" || stageOf(run) === "graphics"
                        ? L("اعمال اصلاحیه‌ها: کشیدن طرح جدید", "Apply corrections: draw a new plan")
                        : L(`اعمال اصلاحیه‌ها: ساخت نسخهٔ ${run.version + 1}`, `Apply corrections: make version ${run.version + 1}`)}
                  </button>
                </div>
              </div>
            )}

            {reviewing && (
              <div className={s.card}>
                <h2 className={s.h2}>{L("تأیید", "Approval")}</h2>
                {r.full_pending && !r.full && (
                  <p className={s.muted}>{L("فایل با کیفیت کامل از وقتی بازبینی باز شد در حال ساخته شدنه؛ تأیید منتظرش می‌مونه و چیزی دوباره ساخته نمی‌شه.", "The full-quality file has been rendering since the review opened; an approval waits for it and nothing is made twice.")}</p>
                )}
                {canApprove ? (
                  !confirm ? (
                    <div>
                      <button className={s.btn} disabled={!!busy || corrections.length > 0} onClick={() => setConfirm(true)}>
                        {r.step === "plan" ? L("تأیید طرح و ساختنش", "Approve the plan and render it") : L(`تأیید ${runName(run)}`, `Approve ${runName(run).toLowerCase()}`)}
                      </button>
                      {corrections.length > 0 && <p className={s.muted}>{L("قبل از تأیید، اصلاحیه‌های باز رو حذف یا اعمال کن.", "Remove or apply the open corrections before approving.")}</p>}
                    </div>
                  ) : (
                    <div className={s.row}>
                      <span className={s.grow}>
                        {r.step === "plan"
                          ? L("گرافیک‌ها طبق طرح ساخته بشن؟ برای هر دقیقه ویدیو حدود ۱۰ دقیقه طول می‌کشه.", "Render the graphics as planned? It takes about 10 minutes per minute of video.")
                          : r.full_on_approval && !r.full
                            ? L(`${runName(run)} تأیید بشه؟ فایل با کیفیت کامل همین حالا ساخته می‌شه و چند دقیقه بعد در Drive هست.`, `Approve ${runName(run).toLowerCase()}? The full-quality file is made now and is in Drive a few minutes later.`)
                            : L(`${runName(run)} تأیید بشه و فایل با کیفیت کامل در Drive کپی بشه؟`, `Approve ${runName(run).toLowerCase()} and copy the full-quality file to Drive?`)}
                      </span>
                      <button className={`${s.btn} ${s.primary}`} disabled={!!busy} onClick={() => act("approve", () => api(`/projects/${project.id}/approve`, { method: "POST", body: { run_id: run.id } }))}>
                        {L("بله، تأیید", "Yes, approve")}
                      </button>
                      <button className={s.btn} onClick={() => setConfirm(false)}>
                        {L("انصراف", "Cancel")}
                      </button>
                    </div>
                  )
                ) : (
                  <p className={s.muted}>{L("این ویدیو رو حامد تأیید می‌کنه. وقتی چیزی برای اصلاح نموند، بهش بگو آماده‌ست.", "Hamed approves this video. When there is nothing left to correct, tell him it is ready.")}</p>
                )}
                <p className={s.rule}>
                  {r.step === "plan"
                    ? L("تأیید طرح فقط ساخت رو شروع می‌کنه؛ ویدیوی ساخته‌شده برای بازبینی به همین‌جا برمی‌گرده.", "Approving the plan only starts the render; the rendered video comes back here for review.")
                    : L("تأیید فقط ویدیوی تمیز رو در Drive می‌ذاره.", "Approval only puts the clean video in Drive.")}{" "}
                  {L("از اینجا چیزی در Instagram یا TikTok پست نمی‌شه.", "Nothing is posted to Instagram or TikTok from here.")}
                </p>
              </div>
            )}
            {error && <div className={s.error}>{error}</div>}
          </div>
        </div>
      )}

      {run.result && run.result.cut_rows && <CutTable rows={run.result.cut_rows} />}
      {run.result && run.result.verify && run.result.verify.length > 0 && (
        <details className={s.card}>
          <summary className={s.h2} style={{ cursor: "pointer" }}>
            {L("بررسی بعد از هر اتصال (نیم ثانیهٔ اول)", "Check after every join (first half second)")}
          </summary>
          <pre className={`${s.pre} ${s.rtl}`}>{run.result.verify.join("\n")}</pre>
        </details>
      )}
    </>
  );
}

function Project({ id }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState("");
  const load = useCallback(
    () =>
      api(`/projects/${id}`)
        .then((x) => {
          setD(x);
          setError("");
        })
        .catch((e) => setError(e.status === 403 ? L("این پروژه با تو به اشتراک گذاشته نشده.", "This project is not shared with you.") : e.message)),
    [id]
  );
  useEffect(() => {
    load();
  }, [load]);
  const latest = d && (d.runs.find((r) => r.id === d.project.latest_run_id) || d.runs[d.runs.length - 1]);
  const tracks = (d && d.tracks) || {};
  const active = !!d && d.runs.some((r) => Object.values(tracks).includes(r.id) && ACTIVE.includes(r.status));
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [active, load]);
  if (error && !d) return <div className={s.error} dir={uiDir()}>{error}</div>;
  if (!d) return <p className={s.muted} dir={uiDir()}>{L("در حال بارگذاری…", "Loading…")}</p>;
  const run = d.runs.find((r) => r.id === sel) || latest;
  const track = run ? trackOf(run) : "base";
  // the current version of the track on screen: the one corrections, approval and «Back to editing» act on
  const current = d.runs.find((r) => r.id === tracks[track]) || latest;
  const p = d.project;
  return (
    <div dir={uiDir()} style={{ display: "contents" }}>
      <nav className={s.crumbs}>
        <Link href="/editing">{L("پروژه‌ها", "Projects")}</Link>
        <span aria-hidden>›</span>
        <span>{p.title}</span>
      </nav>
      <div className={s.head}>
        <span className={s.headIcon} aria-hidden><Clapperboard size={22} /></span>
        <div className={s.grow}>
          <h1 className={s.title} dir="auto">{p.title}</h1>
          <div className={s.headMeta}>
            <span className={`${s.kbLabel} ${s["k_" + p.kind] || ""}`}>{KIND[p.kind] ? L(KIND[p.kind]) : p.kind}</span>
            {latest && <Pill status={latest.status} label={statusLabel(latest)} />}
            <span className={s.kbBadge}>{LANG[p.language] ? L(LANG[p.language]) : p.language}</span>
            {p.topic && <span className={s.kbBadge} dir="auto">{p.topic}</span>}
            {p.settings && p.settings.graphics && p.settings.graphics.voice_only ? (
              p.source_url ? (
                <a className={s.kbBadge} href={p.source_url} target="_blank" rel="noreferrer">
                  <Mic size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> {L("فقط صدا", "voice only")} ↗
                </a>
              ) : (
                <span className={s.kbBadge}>
                  <Mic size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> {L("فقط صدا", "voice only")}
                </span>
              )
            ) : p.start === "twin" ? (
              // a twin video has no footage: it comes from a topic's script
              p.topic_key ? (
                <a className={s.kbBadge} href={"/?t=" + encodeURIComponent(p.topic_key)}>
                  <Sparkles size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> {L("موضوع در تاپیک انجین", "Its topic in the Topic Engine")} ↗
                </a>
              ) : null
            ) : (
              <a className={s.kbBadge} href={p.source_url} target="_blank" rel="noreferrer">
                <Film size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> {L("فیلم خام", "raw footage")} ↗
              </a>
            )}
            {d.owner && (
              <span className={s.kbBadge} style={{ background: "none", padding: 0, gap: 6 }}>
                <Avatar user={d.owner} size={22} /> {L("صاحب پروژه: ", "Owner: ")}{d.owner.id === d.me.id ? L("خودت", "you") : d.owner.name}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className={s.row} style={{ alignItems: "flex-start" }}>
        <div className={s.grow}><ProjectAccess id={p.id} d={d} reload={load} /></div>
        <Link className={`${s.btn}`} href={dubHref(p, d.approved || [])} title={L("دوبله در یک پروژهٔ تازه؛ اول تنظیماتش", "Dub it in a new project; its settings first")} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Languages size={15} aria-hidden /> {L("دوبله", "Dub")}
        </Link>
        <ShareProject id={p.id} title={p.title} />
        {d.can_share && <RemoveProject id={p.id} />}
      </div>
      <ApprovedFiles p={p} files={d.approved || []} />
      <Steps runs={d.runs} project={p} tracks={tracks} track={track} pick={setSel} />
      <NextSteps project={p} stages={d.next_stages || []} reload={load} />
      <GoBack runs={d.runs} tracks={tracks} track={track} current={run} pick={setSel} />
      {d.runs.filter((r) => trackOf(r) === track).length > 1 && (
        <div className={s.seg} role="tablist" aria-label={L("نسخه‌ها", "Versions")}>
          {d.runs.filter((r) => trackOf(r) === track).map((r) => (
            <button key={r.id} role="tab" aria-selected={r.id === run.id} className={r.id === run.id ? s.segOn : ""} onClick={() => setSel(r.id)}>
              {runName(r)}
            </button>
          ))}
        </div>
      )}
      {error && <div className={s.error}>{error}</div>}
      {run && <RunView key={run.id} run={run} project={p} isLatest={run.id === current.id} corrections={(d.corrections_by_run || {})[run.id] || []} canApprove={d.can_approve} me={d.me} reload={load}
        reopenable={reopenTarget(d.runs, run, current)} continuable={continueTarget(run, current)}
        laterSteps={trackOf(run) === "base" && d.runs.some((r) => trackOf(r) !== "base" && r.created_at > run.created_at)} />}
    </div>
  );
}

// Every stage's approved file, each its own file in Drive (the cut, the dub, the subtitled file, the
// graphics file), one click away; and "continue in a new project" for any of them (Hamed, 26 Oct 2026).
function ApprovedFiles({ p, files }) {
  // which approved versions are on the content calendar already
  const [cal, setCal] = useState(null);
  const loadCal = () => api(`/projects/${p.id}/calendar`).then((d) => setCal(d.cards || [])).catch(() => setCal([]));
  useEffect(() => {
    if (files.length) loadCal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, files.length]);
  if (!files.length && !p.from) return null;
  return (
    <div className={s.card} style={{ marginBottom: 12 }}>
      {p.from && (
        <p className={s.muted} style={{ marginTop: 0 }}>
          {L("ادامهٔ ", "Continues ")}
          <Link href={`/editing/p/${p.from.project_id}`}>{p.from.title}</Link>
          {" · "}
          {L(STAGE[p.from.stage])} {L(`نسخهٔ ${p.from.version}`, `version ${p.from.version}`)}
        </p>
      )}
      {files.length > 0 && (
        <>
          <h2 className={s.h2}>
            <FileCheck size={16} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("فایل‌های تأییدشده", "Approved files")}
          </h2>
          <ul className={s.list}>
            {files.map((x) => (
              <li key={x.run_id} className={s.row} style={{ flexWrap: "wrap" }}>
                <b>{L(STAGE[x.stage])}</b>
                <span className={s.muted}>{L(`نسخهٔ ${x.version}`, `version ${x.version}`)}</span>
                <a className={s.kbBadge} href={x.view} target="_blank" rel="noreferrer">
                  <Film size={13} aria-hidden /> {L("باز کردن ویدیو", "Open the video")}
                </a>
                {x.folder && (
                  <a className={s.kbBadge} href={x.folder} target="_blank" rel="noreferrer">
                    <FolderOpen size={13} aria-hidden /> {L("پوشه", "Folder")}
                  </a>
                )}
                <Link className={s.kbBadge} href={`/editing/new?from=${p.id}&run=${x.run_id}&tab=${x.stage === "cut" ? "subtitles" : x.stage === "twin" ? "cut" : "dub"}`}>
                  <Copy size={13} aria-hidden /> {L("ادامه در پروژهٔ جدید", "Continue in a new project")}
                </Link>
                <ToCalendar p={p} file={x} cal={cal} onAdded={loadCal} />
                <ReelCaption p={p} file={x} open={x.run_id === files[files.length - 1].run_id} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// «Add to content calendar» on an approved file (Hamed, Dec 4 2026): a draft Reel card with this file,
// its caption written on the server from what the video says (its subtitles). Once added, the button
// opens the card instead; «+» adds a second card for the same version on purpose.
function ToCalendar({ p, file, cal, onAdded }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const have = (cal || []).filter((c) => c.run_id === file.run_id);
  const add = async (again = false) => {
    setBusy(true);
    setMsg("");
    try {
      const d = await api(`/projects/${p.id}/calendar`, { method: "POST", body: { run_id: file.run_id, again } });
      setMsg(L("کارت ساخته شد؛ کپشن تا یکی دو دقیقه از روی زیرنویس نوشته می‌شه", "Card made; the caption is written from the subtitles within a minute or two"));
      onAdded();
      if (d.card) window.open(`/calendar?board=${d.card.board_id}&card=${d.card.id}`, "_blank", "noopener");
    } catch (e) {
      setMsg(String(e.message || e));
    }
    setBusy(false);
  };
  if (have.length) {
    return (
      <>
        <a className={s.kbBadge} href={`/calendar?board=${have[0].board_id}&card=${have[0].id}`} target="_blank" rel="noreferrer">
          <CalendarCheck size={13} aria-hidden /> {L("در تقویم محتوا", "In the content calendar")}
        </a>
        <button className={s.kbBadge} onClick={() => confirm(L("یک کارت دیگه برای همین نسخه ساخته بشه؟", "Make another card for this same version?")) && add(true)} disabled={busy} title={L("یک کارت دیگه", "Another card")} style={{ cursor: "pointer" }}>
          +
        </button>
        {msg && <span className={s.muted}>{msg}</span>}
      </>
    );
  }
  return (
    <>
      <button className={s.kbBadge} onClick={() => add(false)} disabled={busy || cal === null} style={{ cursor: "pointer" }}>
        <CalendarPlus size={13} aria-hidden /> {busy ? L("در حال ساختن…", "Adding…") : L("افزودن به تقویم محتوا", "Add to content calendar")}
      </button>
      {msg && <span className={s.muted}>{msg}</span>}
    </>
  );
}

// The Instagram caption of an approved version (Hamed, Dec 23 2026: «add this caption section into the platform
// (after approving versions)»): written on the server from what the video says, short and formal
// (`lib/editing/captions.js`), typed over here and kept exactly as typed; «Add to content calendar» puts this
// same text on the card. The newest approved file shows it open; the others open it with a tap, so a caption is
// written only for a version someone looks at.
function ReelCaption({ p, file, open: first }) {
  const [open, setOpen] = useState(first);
  const [c, setC] = useState(null);
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const take = (d) => {
    setC(d);
    setDraft((cur) => (c && cur !== c.text ? cur : d.text || ""));
  };
  useEffect(() => {
    if (!open) return undefined;
    let stop = false;
    let timer = null;
    const load = () =>
      api(`/projects/${p.id}/caption?run=${file.run_id}`)
        .then((d) => {
          if (stop) return;
          take(d);
          if (d.writing) timer = setTimeout(load, 3000);
        })
        .catch((e) => !stop && setMsg(String(e.message || e)));
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, p.id, file.run_id, c && c.writing]);
  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      const d = await api(`/projects/${p.id}/caption`, { method: "POST", body: { run_id: file.run_id, text: draft } });
      setC(d);
      setDraft(d.text);
      setMsg(L("ذخیره شد", "Saved"));
    } catch (e) {
      setMsg(String(e.message || e));
    }
    setBusy(false);
  };
  const again = async () => {
    if (c && c.text && !confirm(L("کپشن دوباره از روی زیرنویس نوشته بشه؟ متن فعلی جایگزین می‌شه.", "Write the caption again from the subtitles? The current text is replaced."))) return;
    setBusy(true);
    setMsg("");
    try {
      const d = await api(`/projects/${p.id}/caption`, { method: "POST", body: { run_id: file.run_id, action: "write" } });
      setC({ ...d, text: "" });
      setDraft("");
    } catch (e) {
      setMsg(String(e.message || e));
    }
    setBusy(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setMsg(L("کپی شد", "Copied"));
    } catch (_) {}
  };
  if (!open) {
    return (
      <button className={s.kbBadge} onClick={() => setOpen(true)} style={{ cursor: "pointer" }}>
        <Sparkles size={13} aria-hidden /> {L("کپشن اینستاگرام", "Instagram caption")}
      </button>
    );
  }
  const writing = c === null || c.writing;
  return (
    <div style={{ flexBasis: "100%", marginTop: 6 }}>
      <div className={s.muted} style={{ marginBottom: 4 }}>
        <Sparkles size={13} aria-hidden style={{ verticalAlign: "-2px" }} /> {L("کپشن اینستاگرام", "Instagram caption")}
        {" · "}
        {writing
          ? L("…در حال نوشتن از روی زیرنویس ویدیو", "Writing it from the video's subtitles…")
          : c.edited_at
            ? L("ویرایش‌شده با دست", "Edited by hand")
            : L("نوشته‌شده از روی زیرنویس؛ قبل از انتشار با ویدیو مقایسه کنید", "Written from the subtitles; check it against the video before posting")}
      </div>
      {c && c.error && !writing && <p className={s.muted}>{L("کپشن نوشته نشد: ", "The caption was not written: ") + c.error}</p>}
      <textarea
        className={s.textarea}
        dir="auto"
        rows={8}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={writing}
        placeholder={writing ? L("…در حال نوشتن", "Writing…") : L("کپشن رو اینجا بنویسید", "Type the caption here")}
        style={{ width: "100%", fontFamily: "inherit", lineHeight: 1.7 }}
      />
      <div className={s.row} style={{ gap: 6, flexWrap: "wrap", marginTop: 4 }}>
        <button className={s.kbBadge} onClick={save} disabled={busy || writing || !c || draft === c.text} style={{ cursor: "pointer" }}>
          <Check size={13} aria-hidden /> {L("ذخیره", "Save")}
        </button>
        <button className={s.kbBadge} onClick={copy} disabled={!draft} style={{ cursor: "pointer" }}>
          <Copy size={13} aria-hidden /> {L("کپی", "Copy")}
        </button>
        <button className={s.kbBadge} onClick={again} disabled={busy || writing} style={{ cursor: "pointer" }}>
          <Sparkles size={13} aria-hidden /> {L("نوشتن دوباره", "Write again")}
        </button>
        {msg && <span className={s.muted}>{msg}</span>}
      </div>
    </div>
  );
}

// Share the project (Hamed, Nov 14 2026: "a share button, to send it to team mates or copy the link"): the
// phone's own share sheet or a copied link, and teammates picked here get a notification that opens it. Who may
// see or edit the project is not changed by it.
function ShareProject({ id, title }) {
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState(null);
  const [to, setTo] = useState([]);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const url = typeof window !== "undefined" ? `${window.location.origin}/editing/p/${id}` : "";
  const toggle = () => {
    setOpen(!open);
    setMsg("");
    if (!people) api(`/projects/${id}/share`).then((d) => setPeople(d.people || [])).catch(() => setPeople([]));
  };
  const copy = async () => {
    try {
      if (navigator.share) await navigator.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        setMsg(L("لینک کپی شد", "Link copied"));
      }
    } catch (_) {
      try {
        await navigator.clipboard.writeText(url);
        setMsg(L("لینک کپی شد", "Link copied"));
      } catch (__) {}
    }
  };
  const send = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await api(`/projects/${id}/share`, { method: "POST", body: { to, note } });
      setMsg(L(`برای ${r.sent} نفر فرستاده شد`, `Sent to ${r.sent}`));
      setTo([]);
      setNote("");
    } catch (e) {
      setMsg(e.message);
    }
    setBusy(false);
  };
  return (
    <div style={{ position: "relative" }}>
      <Button variant="ghost" onClick={toggle} aria-expanded={open}>
        <Share2 size={15} aria-hidden /> {L("اشتراک", "Share")}
      </Button>
      {open && (
        <div className={s.card} style={{ position: "absolute", insetInlineEnd: 0, top: "100%", zIndex: 20, width: 300, marginTop: 6 }}>
          <Button type="button" onClick={copy} style={{ width: "100%" }}>
            <Copy size={14} aria-hidden /> {L("کپی یا فرستادن لینک", "Copy or send the link")}
          </Button>
          <p className={s.muted} style={{ fontSize: 13, margin: "10px 0 4px" }}>{L("یا برای هم‌تیمی‌ها بفرست (اعلان می‌گیرن):", "Or send it to teammates (they get a notification):")}</p>
          {!people ? (
            <p className={s.muted}>{L("در حال بارگذاری…", "Loading…")}</p>
          ) : !people.length ? (
            <p className={s.muted}>{L("کس دیگه‌ای به این پروژه دسترسی نداره.", "No one else can see this project.")}</p>
          ) : (
            people.map((u) => (
              <label key={u.id} className={s.row} style={{ fontSize: 14 }}>
                <input type="checkbox" checked={to.includes(u.id)} onChange={(e) => setTo(e.target.checked ? [...to, u.id] : to.filter((x) => x !== u.id))} />
                <span>{u.name}</span>
              </label>
            ))
          )}
          {people && people.length > 0 && (
            <>
              <textarea className={s.input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={L("یادداشت (اختیاری)", "Note (optional)")} style={{ marginTop: 6 }} />
              <Button type="button" onClick={send} disabled={busy || !to.length} style={{ marginTop: 6 }}>
                {busy ? L("در حال فرستادن…", "Sending…") : L("بفرست", "Send")}
              </Button>
            </>
          )}
          {msg && <p className={s.muted} style={{ marginTop: 6 }}>{msg}</p>}
        </div>
      )}
    </div>
  );
}

// Take the project off the board (owner or Hamed). Asked twice on the page itself, never a browser
// dialog; the files already in Drive stay there.
function RemoveProject({ id }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/projects/${id}`, { method: "DELETE" });
      window.location.href = "/editing";
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  if (!ask)
    return (
      <Button variant="ghost" onClick={() => setAsk(true)} aria-label={L("حذف پروژه", "Delete project")}>
        <Trash2 size={15} aria-hidden /> {L("حذف", "Delete")}
      </Button>
    );
  return (
    <div className={s.card} style={{ maxWidth: 320, marginBottom: 10 }}>
      <p style={{ margin: "0 0 8px", fontSize: 14 }}>{L("این پروژه از تابلو حذف بشه؟ فایل‌هایی که تو درایو هستن سر جاشون می‌مونن.", "Remove this project from the board? Files already in Drive stay where they are.")}</p>
      {error && <div className={s.error}>{error}</div>}
      <div className={s.row}>
        <Button variant="destructive" onClick={go} disabled={busy}>{busy ? L("در حال حذف…", "Deleting…") : L("آره، حذف کن", "Yes, delete")}</Button>
        <Button variant="ghost" onClick={() => setAsk(false)} disabled={busy}>{L("نه", "Cancel")}</Button>
      </div>
    </div>
  );
}

// Who sees the project. Open to the whole team by default; its owner and Hamed can narrow it to
// chosen people (Oct 26 2026).
function ProjectAccess({ id, d, reload }) {
  const a = d.access || { team: true, members: [] };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(a);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const names = Object.fromEntries((d.team || []).map((u) => [u.id, u.name]));
  const label = a.team
    ? L("همهٔ تیم می‌تونن ویرایش کنن", "The whole team can edit")
    : a.members.length
      ? L("ویرایش فقط با: ", "Only these can edit: ") + a.members.map((m) => names[m] || "?").join("، ")
      : L("فقط صاحب پروژه و حامد", "Only its owner and Hamed");
  const Icon = a.team ? Users : Lock;
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/projects/${id}/access`, { method: "POST", body: f });
      setOpen(false);
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ marginBottom: 10 }}>
      <button
        type="button"
        className={s.kbBadge}
        style={{ border: 0, cursor: d.can_share ? "pointer" : "default", gap: 6 }}
        disabled={!d.can_share}
        onClick={() => {
          setF(a);
          setOpen(!open);
        }}
        aria-expanded={open}
      >
        <Icon size={13} aria-hidden /> {label}
        {d.can_share && <ChevronDown size={13} aria-hidden />}
      </button>
      {open && (
        <div className={s.card} style={{ marginTop: 8, maxWidth: 460 }}>
          <label className={s.row} style={{ fontSize: 14 }}>
            <input type="radio" name="pa-mode" checked={f.team} onChange={() => setF({ ...f, team: true })} />
            <span>{L("همهٔ تیم (هر کی به تدوین ویدیو دسترسی داره)", "The whole team (everyone with Video Editing)")}</span>
          </label>
          <label className={s.row} style={{ fontSize: 14 }}>
            <input type="radio" name="pa-mode" checked={!f.team} onChange={() => setF({ ...f, team: false })} />
            <span>{L("فقط این آدم‌ها:", "Only these people:")}</span>
          </label>
          {!f.team && (
            <div style={{ paddingInlineStart: 24 }}>
              {(d.team || []).length ? (
                d.team.map((u) => (
                  <label key={u.id} className={s.row} style={{ fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={f.members.includes(u.id)}
                      onChange={(e) => setF({ ...f, members: e.target.checked ? [...f.members, u.id] : f.members.filter((x) => x !== u.id) })}
                    />
                    <span>{u.name}</span>
                  </label>
                ))
              ) : (
                <p className={s.muted}>{L("هنوز کسی جز خودت تو تیم نیست.", "No one else on the team yet.")}</p>
              )}
            </div>
          )}
          <p className={s.muted} style={{ fontSize: 13 }}>{L("کسایی که دسترسی دارن می‌تونن اصلاح بنویسن، نسخهٔ تازه بسازن و مرحلهٔ بعد رو شروع کنن. صاحب پروژه و حامد همیشه دسترسی دارن. دسترسی‌ها رو صاحب پروژه و حامد عوض می‌کنن؛ تأیید نسخه‌ها مثل قبله.", "People with access can write corrections, make a new version and start the next step. Its owner and Hamed always have access. The owner and Hamed change access; approving versions works as before.")}</p>
          {error && <div className={s.error}>{error}</div>}
          <div className={s.row}>
            <Button onClick={save} disabled={busy}>{busy ? L("در حال ذخیره…", "Saving…") : L("ذخیره", "Save")}</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>{L("بستن", "Close")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// The worker's words for where a version stopped and what it kept (english-sugimotovisa cmd_fail).
const STOP_STEP_FA = { starting: "شروع", transcribing: "پیاده‌سازی متن", "choosing the takes": "انتخاب برداشت‌ها", "cutting and joining": "برش و چسباندن", "checking the cut": "بررسی برش", "copying to Drive": "کپی در درایو" };
// The worker writes its plain reasons in English (english-sugimotovisa REASONS); the known ones in Persian.
const REASON_FA = [
  ["the editing machine ran out of disk space", "فضای دیسک ماشین ویرایش تموم شد"],
  ["the raw video could not be downloaded", "فیلم خام دانلود نشد: ببین لینک درایوش باز می‌شه و روی «هر کسی با لینک» شِیر شده"],
  ["the AI service that chooses the takes was busy", "سرویس هوش مصنوعی که برداشت‌ها رو انتخاب می‌کنه شلوغ بود و بعد از سه بار هم جواب نداد"],
  ["the footage is longer than", "فیلم از حداکثری که ماشین ویرایش می‌گیره بلندتره"],
  ["a step took too long", "یک مرحله بیش از حد طول کشید و متوقف شد"],
  ["the video tool (ffmpeg) refused", "ابزار ساخت ویدیو (ffmpeg) یک مرحله از ساخت ویدیو رو قبول نکرد"],
  ["the editing machine ran out of memory", "حافظهٔ ماشین ویرایش تموم شد"],
  ["GitHub did not start the editing machine", "GitHub اصلاً ماشین ویرایش رو روشن نکرد: پرداخت حساب GitHub ناموفق بوده یا سقف هزینه‌اش پر شده (GitHub → Settings → Billing and plans). بعد از درست شدنش «ادامه از همون‌جا» رو بزن"],
];
function reasonText(err) {
  const hit = REASON_FA.find(([en]) => String(err).startsWith(en));
  return hit ? L(hit[1], err) : err;
}
const KEPT_FA = { transcription: "متن پیاده‌شده", "chosen takes": "برداشت‌های انتخاب‌شده" };

// An edit by hand saved and not yet made into a version (the editor saves as it goes, like CapCut).
function SavedEdit({ projectId, runId }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let gone = false;
    api(`/projects/${projectId}/draft?run=${runId}`).then((r) => !gone && setD(r.draft)).catch(() => {});
    return () => { gone = true; };
  }, [projectId, runId]);
  if (!d) return null;
  return (
    <p className={s.ok} dir={uiDir()}>
      {L(
        `یک ویرایش دستی ذخیره شده (${d.segs.length} تکه، ${new Date(d.saved_at).toLocaleString("fa-IR")}). ویرایشگر رو باز کن تا ادامه بدی؛ هر وقت تموم شد «ساخت نسخه» رو بزن.`,
        `An edit by hand is saved (${d.segs.length} pieces, ${new Date(d.saved_at).toLocaleString()}). Open the editor to carry on; when it is done, tap Make version.`
      )}
    </p>
  );
}

export default function Page({ params }) {
  return <Shell>{() => <Project id={params.id} />}</Shell>;
}

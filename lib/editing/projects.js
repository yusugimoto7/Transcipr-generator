// Projects, versions (runs) and corrections of the Video Editing section. Every read goes through
// the signed-in user and canSee: a project is open to the whole team unless its owner or the admin
// narrowed it to chosen people (Hamed, Oct 26 2026), and a project id someone may not see answers
// 403 whatever the URL says. The editing itself is done by the rough-cut worker in
// the english-sugimotovisa repository (lib/editing/store.js dispatch); this file never cuts.

import { get, put, list, update, dispatch, workerRefused, newId, putShot, getShot, getWorkText, VOICE_PATH } from "./store";

export const KINDS = { reel: "Reel 9:16", youtube: "YouTube 16:9", course: "Course lesson" };
export const LANGS = { fa: "Farsi", en: "English" };
export const ACTIVE = ["queued", "preparing", "deciding", "rendering", "verifying", "delivering"];

// The stages of a video, each with its own versions, corrections and approval. The work is done by
// the team's skills in english-sugimotovisa: video-rough-cut's method (cut), video-transcribe
// (subtitles), video-motion-graphics (graphics: a storyboard plan with still frames is approved
// first, then rendered). Each later stage starts from the approved cut.
// Names are pairs [Persian, English] (lib/i18n.js), read with L() where drawn.
export const STAGES = { cut: ["برش", "Cut"], dub: ["دوبله", "Dub"], twin: ["ویدیوی توین", "Twin video"], subtitles: ["زیرنویس", "Subtitles"], graphics: ["موشن‌گرافیک", "Motion graphics"] };
export const stageOf = (run) => (run && run.stage) || "cut";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ID = { p: /^p-[a-f0-9]{12}$/, r: /^r-[a-f0-9]{12}$/, c: /^c-[a-f0-9]{12}$/, u: /^u-[a-f0-9]{12}$/ };
export function checkId(kind, v) {
  if (!ID[kind].test(String(v || ""))) throw new HttpError(404, "not found");
  return v;
}

export function isAdmin(u) {
  return u && u.role === "admin";
}

// Who sees a project. Without `access` (every project made before sharing existed) it is the team's.
export function accessOfProject(project) {
  const a = (project && project.access) || {};
  return { team: a.team !== false, members: Array.isArray(a.members) ? a.members : [] };
}

export function canSee(user, project) {
  if (!user || !project) return false;
  if (isAdmin(user) || project.owner_id === user.id) return true;
  const a = accessOfProject(project);
  return a.team || a.members.includes(user.id);
}

// Only the owner and the admin change who sees a project.
export function canShare(user, project) {
  return !!user && !!project && (isAdmin(user) || project.owner_id === user.id);
}

export async function setProjectAccess(user, project, body) {
  if (!canShare(user, project)) throw new HttpError(403, "only the project's owner or Hamed changes who sees it");
  const team = body && body.team !== false;
  const members = team ? [] : [...new Set((Array.isArray(body && body.members) ? body.members : []).filter((x) => ID.u.test(String(x))))].filter((x) => x !== project.owner_id);
  const access = { team, members };
  await update(`projects/${project.id}.json`, (p) => ({ ...p, access, updated_at: Date.now() }), `app: who sees ${project.id}`);
  return access;
}

// Taking a card off the board (Hamed, Nov 11 2026: "an option to remove / delete cards"). Owner or admin,
// like access. The record stays on editing-data with removed_at, so its runs, corrections and Drive files
// are untouched and a mistaken removal can be put back by hand; every screen and route treats it as gone.
export async function removeProject(user, project) {
  if (!canShare(user, project)) throw new HttpError(403, "only the project's owner or Hamed removes it");
  await update(`projects/${project.id}.json`, (p) => ({ ...p, removed_at: Date.now(), removed_by: user.id }), `app: remove ${project.id}`);
}

export async function loadProject(user, id) {
  checkId("p", id);
  const rec = await get(`projects/${id}.json`);
  if (!rec || rec.data.removed_at) throw new HttpError(404, "not found");
  if (!canSee(user, rec.data)) throw new HttpError(403, "this project is not shared with you");
  return rec.data;
}

export async function runsOf(projectId) {
  const runs = (await list("runs/")).map((x) => x.data).filter((r) => r.project_id === projectId).sort((a, b) => a.created_at - b.created_at);
  return Promise.all(runs.map(notStarted));
}

// A run still «Waiting to start» minutes after it was queued: GitHub may have refused to start the
// worker at all (billing), which nothing else would ever report. It is then marked stopped with
// GitHub's reason, so the page says so and «Continue» starts it again once that is fixed.
export const NOT_STARTED = "GitHub did not start the editing machine";
async function notStarted(run) {
  if (!run || run.status !== "queued" || Date.now() - (run.created_at || 0) < 3 * 60000) return run;
  let why = await workerRefused(run.created_at).catch(() => "");
  // The token may not be allowed to read the repository's Actions (Nov 30 2026: the check above found
  // nothing and the versions still waited). The worker marks a run «preparing» within a minute or two
  // of being started, so one still queued after 30 minutes was never started, whatever the reason.
  if (!why && Date.now() - (run.created_at || 0) > 30 * 60000) why = "it was still waiting after 30 minutes (GitHub Actions may be out of minutes or blocked by its budget: Settings → Billing → Budgets)";
  if (!why) return run;
  const error = `${NOT_STARTED}: ${why}`;
  return update(`runs/${run.id}.json`, (r) => (r.status === "queued" ? { ...r, status: "failed", stopped_at: "start", error, updated_at: Date.now() } : r)).catch(() => ({ ...run, status: "failed", error }));
}

export async function correctionsOf(runId) {
  // a correction timed only by its screenshot has no out_s until the worker reads it: last
  return (await list(`corrections/${runId}/`)).map((x) => x.data).filter((c) => !c.deleted).sort((a, b) => (a.out_s ?? 1e9) - (b.out_s ?? 1e9));
}

// The approved file of every stage of a project, latest version of each, in stage order: the cut (2 min
// of a 10 min recording), the dub, the subtitled file, the graphics file. Each is its own file in Drive,
// reachable in one click from the card and the project page (Hamed, 26 Oct 2026).
export function approvedFiles(runs) {
  return ORDER.map((stage) => {
    const ok = runs.filter((r) => stageOf(r) === stage && r.status === "approved" && r.delivery && r.delivery.file_id);
    const r = ok.sort((a, b) => b.version - a.version)[0];
    if (!r) return null;
    // the review preview is the shared, playable copy: the picker's thumbnails and player use it
    const pv = (r.result && r.result.preview) || null;
    return { stage, run_id: r.id, version: r.version, file_id: r.delivery.file_id, view: r.delivery.view, folder: r.delivery.folder,
      preview: pv ? { id: pv.id, embed: pv.embed } : null, output_s: r.result && r.result.output_s };
  }).filter(Boolean);
}

// The version the board shows for a project: with subtitles and graphics going on side by side, the step that
// needs the team most (waiting for review, then stopped, then being made), else the version changed last.
const BOARD_ORDER = ["review", "failed", ...ACTIVE];
function boardRun(p, rs, runs) {
  const cur = Object.values(tracksOf(p, rs)).map((id) => runs.get(id)).filter(Boolean);
  for (const st of BOARD_ORDER) {
    const r = cur.find((x) => x.status === st);
    if (r) return r;
  }
  return runs.get(p.latest_run_id) || null;
}

export async function listProjects(user, ownerFilter) {
  const projects = (await list("projects/")).map((x) => x.data);
  const all = await Promise.all((await list("runs/")).map((x) => x.data).map(notStarted));
  const runs = new Map(all.map((r) => [r.id, r]));
  const byProject = new Map();
  for (const r of all) byProject.set(r.project_id, [...(byProject.get(r.project_id) || []), r]);
  return projects
    .filter((p) => !p.removed_at && canSee(user, p) && (!ownerFilter || p.owner_id === ownerFilter))
    .map((p) => ({ ...p, latest: boardRun(p, byProject.get(p.id) || [], runs), approved: approvedFiles(byProject.get(p.id) || []) }))
    .sort((a, b) => (b.latest?.updated_at || b.created_at) - (a.latest?.updated_at || a.created_at));
}

// ---- source link ------------------------------------------------------------------------------

export function driveId(url) {
  const u = String(url || "");
  const m = u.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || u.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : "";
}

// The worker downloads Drive files through their /file/d/<id>/ form, so that is what is stored.
export function normaliseSource(url) {
  const u = String(url || "").trim();
  if (!/^https:\/\/\S+$/i.test(u)) throw new HttpError(400, "paste the full https:// link of the video");
  if (/drive\.google\.com|docs\.google\.com/.test(u)) {
    const id = driveId(u);
    if (!id) throw new HttpError(400, "this Drive link does not point to one file; open the video in Drive and copy its link");
    return { url: `https://drive.google.com/file/d/${id}/view`, download: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` };
  }
  return { url: u, download: u };
}

// Accept a link only if the worker will be able to download it.
export async function checkSource(download) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(download, { headers: { Range: "bytes=0-1023" }, redirect: "follow", signal: ctrl.signal, cache: "no-store" });
    const type = res.headers.get("content-type") || "";
    const head = new Uint8Array(await res.arrayBuffer()).slice(0, 64);
    const text = new TextDecoder().decode(head).toLowerCase();
    if (!res.ok || type.includes("text/html") || text.includes("<html") || text.includes("<!doctype")) {
      throw new HttpError(400, "the video cannot be downloaded: in Drive, set sharing to \"Anyone with the link\" and try again");
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "the link did not answer in time; check it opens in a private browser window");
  } finally {
    clearTimeout(timer);
  }
}

// ---- actions ----------------------------------------------------------------------------------

async function startRun(run) {
  await put(`runs/${run.id}.json`, run, null, `app: run ${run.id} queued`);
  try {
    await dispatch(run.id, "run", stageOf(run));
  } catch (e) {
    await update(`runs/${run.id}.json`, (r) => ({ ...r, status: "failed", error: String(e.message || e), updated_at: Date.now() }));
    throw new HttpError(502, String(e.message || e));
  }
}

// Subtitles need no check of their own (Hamed, Dec 23 2026: «این مرحله‌ای هم که ساب تایتل رو میخواد بزنه لازم
// نیست من ساب تایتل رو چک بکنم. ساب تایتل رو نهایی کن، بیا روی ویدیو و روی ویدیو ادیتور اگه لازم باشه من اونجا
// دستی … تغییرات رو اعمال بکنم»): every subtitles version carries `auto_approve`, so the worker burns its
// full-quality file and approves it in the same job; a change is made in the hand editor, or by taking the
// version back to editing.
function newRun(project, user, version, extra = {}) {
  const auto = (extra.stage || "cut") === "subtitles" ? { auto_approve: { by: user.id, at: Date.now() } } : {};
  return {
    id: newId("r"),
    project_id: project.id,
    owner_id: project.owner_id,
    version,
    stage: "cut",
    step: "",
    status: "queued",
    stage_note: "waiting for the editing machine",
    requested_by: user.id,
    prev_run_id: null,
    corrections: [],
    created_at: Date.now(),
    updated_at: Date.now(),
    ...auto,
    ...extra,
  };
}

// A finished video can start at a later stage (Hamed, Oct 26 2026): subtitles only, or motion
// graphics only, with the settings chosen on the New project page. The worker then takes the
// project's own video as the cut (english-sugimotovisa rough_cut_service.py cmd_stage).
// "dub": a Farsi video dubbed into English or an English one into Farsi, by english-sugimotovisa's
// dub pipeline (Hamed, Oct 26 2026). An approved dub takes the cut's place for the later stages.
// "twin": a digital-twin video of a script (Hamed, Dec 5 2026: every twin video the Topic Engine asks
// for is a project here, voiced by the worker the way a dub is). An approved twin takes the cut's place too.
const STARTS = ["cut", "dub", "twin", "subtitles", "graphics"];
const ORDER = ["cut", "dub", "twin", "subtitles", "graphics"];
const int = (v, lo, hi) => {
  const n = Math.round(Number(v) || 0);
  return n ? Math.max(lo, Math.min(hi, n)) : 0;
};
// Subtitle settings (Hamed, 10 Nov 2026: "the subtitles' height on the screen, font, style, language and
// size"), app/editing/SubtitleStyle.jsx. Ids and colours the worker knows (english-sugimotovisa
// config/video_stages.json subtitle_fonts / subtitle_looks / subtitle_colours); 0 or "" keeps the
// approved style. Pixels on the 1080x1920 (or 1920x1080) frame; the worker clamps again. `at` says when
// they last changed: a subtitles version made after that draws them.
const SUB_FONT_IDS = ["vazirmatn-extrabold", "vazirmatn-black", "vazirmatn-bold", "vazirmatn-medium", "lalezar"];
const SUB_LOOK_IDS = ["classic", "box", "plain", "light"];
const SUB_COLOURS = ["#FFFFFF", "#FFE600", "#F28C28", "#32D5FF", "#5BE37D", "#FF5C8A", "#111111"];
export function cleanSubtitles(sub, at = 0) {
  sub = sub || {};
  const colour = (c) => (SUB_COLOURS.includes(String(c || "").toUpperCase()) ? String(c).toUpperCase() : "");
  return {
    size: int(sub.size, 32, 130),
    position_y: int(sub.position_y, 120, 1700),
    words_per_group: int(sub.words_per_group, 2, 4),
    font: SUB_FONT_IDS.includes(sub.font) ? sub.font : "",
    look: SUB_LOOK_IDS.includes(sub.look) ? sub.look : "",
    colour: colour(sub.colour),
    highlight: colour(sub.highlight),
    language: ["fa", "en"].includes(sub.language) ? sub.language : "",
    at: at || Number(sub.at) || 0,
  };
}

// A twin video's own settings: the script it speaks, the HeyGen look it is drawn in (lib/video-looks.js),
// its shape, or the id of a twin video HeyGen already made, to bring in as it is.
function cleanTwin(tw) {
  const hex = (v) => (/^[0-9a-f]{32}$/.test(String(v || "")) ? String(v) : "");
  return {
    script: String((tw && tw.script) || "").trim().slice(0, 12000),
    look_id: hex(tw && tw.look_id),
    aspect_ratio: ["9:16", "16:9", "1:1"].includes(tw && tw.aspect_ratio) ? tw.aspect_ratio : "9:16",
    language: "en",
    ...(hex(tw && tw.heygen_video_id) ? { heygen_video_id: hex(tw.heygen_video_id) } : {}),
  };
}

function cleanSettings(raw) {
  const sub = (raw && raw.subtitles) || {};
  const gfx = (raw && raw.graphics) || {};
  const dub = (raw && raw.dub) || {};
  // Who speaks (Hamed, 27 Oct 2026): [{name, voice_id}] in the order they first speak, voice "hamed" (the approved
  // clone) or a HeyGen public voice id from the worker's catalogue; fewer than two means Hamed's voice only.
  // The worker checks the ids against config/video_process.json and refuses one it does not know.
  // A cast entry may name a known person (person_id, cast/<id>.json: the worker then uses that person's own
  // voice) or be a new person (name + voice; the worker makes their record after the run). Mode "auto"
  // (Hamed, 28 Oct 2026) names nobody: the worker counts the voices and recognises the known people.
  const speakers = (Array.isArray(dub.speakers) ? dub.speakers : [])
    .slice(0, 4)
    .map((x, i) => ({
      name: String((x && x.name) || "").trim().slice(0, 40) || `Speaker ${i + 1}`,
      voice_id: /^[A-Za-z0-9]{16,40}$/.test(String((x && x.voice_id) || "")) ? String(x.voice_id) : "hamed", // HeyGen ids are 32 hex, ElevenLabs ids 20 mixed-case
      ...(/^(hamed|pe-[a-f0-9]{12})$/.test(String((x && x.person_id) || "")) ? { person_id: String(x.person_id) } : {}),
    }));
  const mode = dub.mode === "auto" ? "auto" : speakers.length >= 2 ? "cast" : "one";
  // Pixels on the 1080x1920 (or 1920x1080) frame; 0 keeps the approved style. The worker clamps
  // again to subtitle_style in config/video_stages.json.
  return {
    subtitles: cleanSubtitles(sub, Date.now()),
    graphics: {
      amount: ["light", "normal", "rich"].includes(gfx.amount) ? gfx.amount : "normal",
      // the look (config/graphics_templates.json on the worker's main); an id the worker does not know draws the original
      template: /^[a-z0-9-]{1,30}$/.test(String(gfx.template || "")) ? String(gfx.template) : "canvas",
      brief: String(gfx.brief || "").trim().slice(0, 1000),
      // a voice and nothing else (Hamed, Nov 4 2026): the canvas covers the whole video, no speaker,
      // so no subtitles either (graphic text and subtitles never show together)
      voice_only: !!gfx.voice_only,
      with_subtitles: !!gfx.with_subtitles && !gfx.voice_only,
    },
    // Characters and tone (Hamed, 28 Oct 2026: the first officer dub read like a word-for-word translation):
    // free text the translator adapts the script with (who each person is, the register, the comedy).
    dub: { to: dub.to === "fa" ? "fa" : "en", mode, brief: String(dub.brief || "").trim().slice(0, 1000), ...(mode === "cast" ? { speakers } : {}) },
    ...(raw && raw.twin ? { twin: cleanTwin(raw.twin) } : {}),
  };
}

export async function createProject(user, body) {
  const title = String(body.title || "").trim().slice(0, 120);
  if (!title) throw new HttpError(400, "give the project a title");
  const kind = KINDS[body.kind] ? body.kind : "reel";
  const start = STARTS.includes(body.start) ? body.start : "cut";
  if (start !== "cut" && process.env.EDITING_STAGES !== "on") throw new HttpError(409, "subtitles and motion graphics are not switched on yet");
  // "auto": the worker listens for the language; a chosen one is used as is
  // the cut and its subtitles in one review (Hamed, Dec 23 2026: «همش با هم انجام بشه»), on by default on the
  // page; needs the worker that knows the stages
  const cutSubs = start === "cut" && body.with_subtitles !== false && process.env.EDITING_STAGES === "on";
  const settings = start !== "cut" ? cleanSettings(body.settings) : cutSubs ? { subtitles: cleanSettings(body.settings).subtitles, cut_subtitles: true } : null;
  // a dub's spoken language is the other one of its direction
  const language_fixed = start === "cut" || start === "dub" || start === "twin" || body.language !== "auto";
  const language = start === "twin" ? "en" : start === "dub" ? (settings.dub.to === "fa" ? "en" : "fa") : LANGS[body.language] ? body.language : "fa";
  if (start === "twin") {
    const tw = settings.twin || {};
    if (!tw.heygen_video_id && tw.script.length < 40) throw new HttpError(400, "the script is empty or too short");
    // the same HeyGen video is brought in once: asked again, it is the project it already is
    if (tw.heygen_video_id) {
      const same = (await list("projects/")).map((x) => x.data).find((p) => !p.removed_at && p.settings && p.settings.twin && p.settings.twin.heygen_video_id === tw.heygen_video_id);
      if (same) {
        // brought in before without its topic: the topic that asks for it now becomes its topic,
        // so the topic's video panel and the project find each other
        if (!same.topic_key && body.topic_key) {
          return update(`projects/${same.id}.json`, (p) => ({ ...p, topic_key: String(body.topic_key).slice(0, 300), topic: p.topic || String(body.topic || "").slice(0, 200), updated_at: Date.now() }), `app: topic of ${same.id}`);
        }
        return same;
      }
    }
  }
  // From another project's approved file (Hamed, 26 Oct 2026: "use the existing card"): a new project
  // whose video is that file, read by the worker through Drive. The project it came from is kept.
  let src, from = null, source_file_id = "";
  if (start === "twin") {
    src = { url: "" }; // nothing to download: the worker makes the video (or fetches it from HeyGen)
  } else if (body.from && body.from.project_id) {
    const origin = await loadProject(user, body.from.project_id);
    const file = approvedFiles(await runsOf(origin.id)).find((f) => f.run_id === body.from.run_id);
    if (!file) throw new HttpError(400, "that project has no approved file of that stage");
    src = { url: file.view };
    source_file_id = file.file_id;
    from = { project_id: origin.id, title: origin.title, run_id: file.run_id, stage: file.stage, version: file.version };
  } else if (start === "graphics" && settings.graphics.voice_only && body.voice_file) {
    // a voice recorded or uploaded in the app, already on editing-data (/api/editing/voices)
    if (!VOICE_PATH.test(String(body.voice_file)) || !(await getShot(body.voice_file).catch(() => null))) throw new HttpError(400, "the voice was not found: record or upload it again");
    src = { url: "" };
  } else {
    src = normaliseSource(body.source_url);
    await checkSource(src.download);
  }
  const project = {
    id: newId("p"),
    owner_id: user.id,
    title,
    topic: String(body.topic || "").trim().slice(0, 200),
    source_url: src.url,
    ...(from ? { source_file_id, from } : {}),
    ...(src.url === "" && start !== "twin" ? { voice_file: body.voice_file } : {}),
    // the topic a twin video was asked for on: its page shows the result (lib/editing/notify.js)
    ...(start === "twin" && body.topic_key ? { topic_key: String(body.topic_key).slice(0, 300) } : {}),
    kind,
    language,
    language_fixed,
    start,
    ...(settings ? { settings } : {}),
    wants_subtitles: false, // phase 2
    created_at: Date.now(),
    latest_run_id: "",
    latest_version: 1,
  };
  const run = newRun(project, user, 1, start === "cut" ? withSubs(project) : { stage: start, step: start === "graphics" ? "plan" : "" });
  project.latest_run_id = run.id;
  project.tracks = { [trackOf(run)]: run.id };
  await put(`projects/${project.id}.json`, project, null, `app: project ${project.id}`);
  await startRun(run);
  return project;
}

export function parseOut(v) {
  const s = String(v || "").trim();
  const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!m) throw new HttpError(400, "write the time as seconds (109) or minutes:seconds (1:49)");
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
}

// A cut version of a project made "cut and subtitles together" carries its subtitles: the worker writes them on
// the cut's preview for the same review, and the approval delivers the subtitled file as an approved subtitles
// version too (english-sugimotovisa cut_subtitles, deliver_cut_subtitles).
const withSubs = (project) => (((project.settings || {}).cut_subtitles) ? { with_subtitles: true } : {});
// Subtitle lines typed in the hand editor: [{ before, text, src_s }], src_s the line's start in the original's
// seconds, which stay true whatever the edit does to the cut (the worker places them in the new version).
function subtitleEditsFrom(body) {
  const list = Array.isArray(body.subtitles) ? body.subtitles.slice(0, 400) : [];
  const out = list
    .map((e) => ({ before: String(e.before || "").slice(0, 4000), text: String(e.text || "").replace(/[\r\n]+/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, 4000), src_s: Math.round(Number(e.src_s) * 100) / 100 }))
    .filter((e) => e.text && Number.isFinite(e.src_s) && e.src_s >= 0 && !sameText(e.before, e.text));
  return out.length ? { subtitle_edits: out } : {};
}
const corrOf = (corr) => corr.map((c) => ({ id: c.id, out: c.out, out_s: c.out_s, note: c.note, author_id: c.author_id, images: c.images || [], general: !!c.general, ...(c.line ? { line: c.line, before: c.before, text: c.text } : {}) }));

// ---- tracks (Hamed, Dec 23 2026: «یه ورژن اد ساب تایتل داشته باشم، یه ورژن موشن گرافیک … جفت اینا با هم موازی
// جلو بره») -------------------------------------------------------------------------------------------
// A project has three tracks, each with its own current version, corrections and approval: "base" (the cut, the
// dub or the twin video), "subtitles" and "graphics". Once the base is approved, subtitles and motion graphics
// both start from it and go on side by side. `project.tracks` names each track's current version;
// `latest_run_id` stays the version changed last (the board shows it). A project made before tracks has none:
// its tracks are read from its versions (`tracksOf`) and written the first time one changes.
export const TRACKS = ["base", "subtitles", "graphics"];
export const trackOf = (run) => ({ subtitles: "subtitles", graphics: "graphics" }[stageOf(run)] || "base");
export function tracksOf(project, runs) {
  const t = { ...(project.tracks || {}) };
  const latest = runs.find((r) => r.id === project.latest_run_id);
  for (const k of TRACKS) {
    if (t[k] && runs.some((r) => r.id === t[k])) continue;
    if (latest && trackOf(latest) === k) t[k] = latest.id;
    else {
      const newest = runs.filter((r) => trackOf(r) === k).sort((a, b) => b.created_at - a.created_at)[0];
      if (newest) t[k] = newest.id;
      else delete t[k];
    }
  }
  return t;
}
// The current version of the track `ref` names: a track, or one of its versions (the page sends the version it
// shows). No ref: the track of the version changed last.
async function trackRun(project, ref) {
  const runs = await runsOf(project.id);
  let track = TRACKS.includes(ref) ? ref : null;
  if (!track) {
    const r = runs.find((x) => x.id === (ref || project.latest_run_id));
    if (!r) throw new HttpError(404, "this project has no version yet");
    track = trackOf(r);
  }
  const cur = tracksOf(project, runs);
  const run = runs.find((r) => r.id === cur[track]);
  if (!run) throw new HttpError(404, "this step has no version yet");
  return { run, track, runs };
}
// The project with `next` as its track's current version; `expect` is the version that must still be current.
function pointTo(p, runs, next, expect) {
  const track = trackOf(next);
  const cur = tracksOf(p, runs);
  if (expect !== undefined && (cur[track] || null) !== expect) throw new HttpError(409, "a newer version was just started; reload the page");
  return { ...p, tracks: { ...cur, [track]: next.id }, latest_run_id: next.id, latest_version: next.version };
}

export async function addCorrection(user, project, body) {
  const { run } = await trackRun(project, body.run_id);
  if (body.run_id && body.run_id !== run.id) throw new HttpError(409, "a newer version exists; reload the page");
  if (run.status !== "review") throw new HttpError(409, "corrections can be added while the latest version is waiting for review");
  // the automatic cut would start again from the footage and drop what was done by hand
  if (run.hand) throw new HttpError(409, "this version was edited by hand: open the editor again to change it");
  const shots = shotsFrom(body.images);
  // a note on the whole video has no second; otherwise, with a screenshot the time may be left out:
  // the worker reads it from the player in the picture
  const general = !!body.general;
  const hasOut = !general && String(body.out || "").trim() !== "";
  if (!general && !hasOut && !shots.length) throw new HttpError(400, "write the second, or add a screenshot that shows the player's time");
  const out_s = hasOut ? parseOut(body.out) : null;
  const dur = run.result && run.result.output_s;
  if (hasOut && dur && out_s > dur + 0.5) throw new HttpError(400, `this version is only ${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, "0")} long`);
  // a spoken review can run long; a note cut short loses what was asked at its end
  const note = String(body.note || "").trim().slice(0, 4000);
  if (!note && !shots.length) throw new HttpError(400, "say what is wrong at that moment");
  const c = { id: newId("c"), run_id: run.id, project_id: project.id, author_id: user.id, out: hasOut ? String(body.out).trim() : "", out_s, note, general, created_at: Date.now() };
  c.images = [];
  for (const [i, buf] of shots.entries()) {
    const p = `shots/${c.id}-${i + 1}.jpg`;
    await putShot(p, buf, `app: screenshot for ${c.id}`);
    c.images.push(p);
  }
  await put(`corrections/${run.id}/${c.id}.json`, c, null, `app: correction on ${run.id}`);
  return c;
}

// ---- subtitle editor -----------------------------------------------------------------------------
// The lines of a subtitles version, each with its time (Hamed, 27 Oct 2026: "an editor for
// transcripts"; Farhad could not fix one wrong word). The worker returns them as result.lines;
// versions made before that are read from its work files. A changed line is a correction that
// carries the line, the text it had and the new text: the worker writes it exactly as typed
// (english-sugimotovisa video_stages.line_edits), so a typo is fixed without a model guessing.

const sameText = (a, b) => String(a || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim() === String(b || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;

export async function subtitleLines(project, runId) {
  checkId("r", runId);
  const rec = await get(`runs/${runId}.json`);
  if (!rec || rec.data.project_id !== project.id) throw new HttpError(404, "not found");
  if (stageOf(rec.data) !== "subtitles" && !(rec.data.result && rec.data.result.with_subtitles)) return [];
  const r = rec.data.result || {};
  if (Array.isArray(r.lines) && r.lines.length) return r.lines;
  const [txt, isl] = await Promise.all([getWorkText(`runs/${runId}/work/sub/corrected.txt`), getWorkText(`runs/${runId}/work/sub/cut_islands.json`)]);
  if (!txt || !isl) return [];
  let times = [];
  try {
    times = JSON.parse(isl);
  } catch (_) {}
  // older versions hold the no-break space written out as six characters
  const lines = txt.split("\n").filter((l) => l.trim()).map((l) => l.replace(/\\u00a0/gi, "\u00a0"));
  return lines.map((text, i) => ({ n: i + 1, start: times[i] ? Math.round(times[i].start * 100) / 100 : null, end: times[i] ? Math.round(times[i].end * 100) / 100 : null, text }));
}

// edits: [{ line, text }]. A line typed back to what it was drops its earlier edit.
export async function editSubtitleLines(user, project, body) {
  const { run } = await trackRun(project, body.run_id || "subtitles");
  if (body.run_id && body.run_id !== run.id) throw new HttpError(409, "a newer version exists; reload the page");
  const hasLines = stageOf(run) === "subtitles" || (run.result && run.result.with_subtitles);
  if (run.status !== "review" || !hasLines) throw new HttpError(409, "subtitle lines can be changed while a subtitles version is waiting for review");
  const lines = await subtitleLines(project, run.id);
  if (!lines.length) throw new HttpError(409, "this version's subtitle lines could not be read");
  const edits = Array.isArray(body.edits) ? body.edits.slice(0, 500) : [];
  const open = (await correctionsOf(run.id)).filter((c) => c.line);
  let added = 0, removed = 0;
  for (const e of edits) {
    const line = lines.find((l) => l.n === Number(e.line));
    if (!line) throw new HttpError(400, `there is no line ${e.line}`);
    // never shorter than the line it replaces: a 233-word line cut at 400 characters lost the second half of
    // the video's subtitles (4 Nov 2026)
    const text = String(e.text || "").replace(/[\r\n]+/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, Math.max(4000, line.text.length * 2));
    if (!text) throw new HttpError(400, `line ${line.n} cannot be empty: every line stays, so write what is said there`);
    for (const c of open.filter((c) => c.line === line.n)) {
      const rec = await get(`corrections/${run.id}/${c.id}.json`);
      if (rec) await put(`corrections/${run.id}/${c.id}.json`, { ...rec.data, deleted: true, deleted_by: user.id }, rec.sha, `app: subtitle line ${line.n} edited again`);
      removed++;
    }
    if (sameText(text, line.text)) continue;
    const t = line.start || 0;
    const c = { id: newId("c"), run_id: run.id, project_id: project.id, author_id: user.id, out: clock(t), out_s: t,
      note: `«${line.text.replace(/\u00a0/g, " ")}» → «${text}»`, general: false, images: [], line: line.n, before: line.text, text, created_at: Date.now() };
    await put(`corrections/${run.id}/${c.id}.json`, c, null, `app: subtitle line ${line.n} on ${run.id}`);
    added++;
  }
  return { added, removed };
}

// Up to 3 screenshots per correction, sent as JPEG data URLs (the page shrinks them to 1600 px first).
const MAX_SHOTS = 3;
const MAX_SHOT_BYTES = 1.5 * 1024 * 1024;
function shotsFrom(images) {
  const list = Array.isArray(images) ? images.slice(0, MAX_SHOTS + 1) : [];
  if (list.length > MAX_SHOTS) throw new HttpError(400, `at most ${MAX_SHOTS} screenshots per correction`);
  return list.map((u) => {
    const m = String(u || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw new HttpError(400, "a screenshot could not be read; try another picture");
    const buf = Buffer.from(m[1], "base64");
    if (buf.length > MAX_SHOT_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, "a screenshot is too large or not a picture");
    return buf;
  });
}

// A screenshot belongs to a correction of this project (the caller loaded the project for the user).
export async function shotOf(project, name) {
  const m = String(name || "").match(/^(c-[a-f0-9]{12})-[1-9]\.jpg$/);
  if (!m) throw new HttpError(404, "not found");
  const path = `shots/${name}`;
  for (const r of await runsOf(project.id)) {
    const inRun = (r.corrections || []).some((c) => (c.images || []).includes(path));
    const open = inRun || (await correctionsOf(r.id)).some((c) => (c.images || []).includes(path));
    if (open) return path;
  }
  throw new HttpError(404, "not found");
}

export async function deleteCorrection(user, project, runId, cid) {
  checkId("r", runId);
  checkId("c", cid);
  const rec = await get(`corrections/${runId}/${cid}.json`);
  if (!rec || rec.data.project_id !== project.id) throw new HttpError(404, "not found");
  if (!isAdmin(user) && rec.data.author_id !== user.id) throw new HttpError(403, "only its author can remove a correction");
  const { run } = await trackRun(project, runId);
  if (run.id !== runId || run.status !== "review") throw new HttpError(409, "this version is no longer being reviewed");
  await put(rec.path || `corrections/${runId}/${cid}.json`, { ...rec.data, deleted: true, deleted_by: user.id }, rec.sha);
}

// New version: the corrections on the version under review, or a retry of a failed one.
export async function rerun(user, project, ref) {
  const { run, runs } = await trackRun(project, ref);
  let extra;
  if (run.status === "review") {
    const corr = await correctionsOf(run.id);
    if (!corr.length) throw new HttpError(400, "add at least one correction first");
    extra = { prev_run_id: run.id, corrections: corrOf(corr) };
    // corrections on a rendered graphics version change the storyboard first: a new plan to approve
    if (stageOf(run) !== "cut") extra = { ...extra, stage: stageOf(run), step: stageOf(run) === "graphics" ? "plan" : "" };
    // a cut made with its subtitles: the next version has them too; a hand version takes typed subtitle lines
    // only (its cut is changed in the editor), so it is the same hand edit with new lines
    else extra = { ...extra, ...withSubs(project), ...(run.hand ? { hand: run.hand } : {}) };
  } else if (run.status === "failed") {
    extra = { prev_run_id: run.prev_run_id || null, corrections: run.corrections || [], retry_of: run.id, stage: stageOf(run), step: run.step || "", plan_run_id: run.plan_run_id || null, ...(run.hand ? { hand: run.hand } : {}),
      ...(run.with_subtitles ? { with_subtitles: true } : {}), ...(run.subtitle_edits ? { subtitle_edits: run.subtitle_edits } : {}), ...(run.restyle ? { restyle: true } : {}), ...(run.script ? { script: run.script } : {}), ...(run.approve_on_review ? { approve_on_review: run.approve_on_review } : {}) };
  } else {
    throw new HttpError(409, "the latest version is still being made or is already approved");
  }
  const next = newRun(project, user, await nextVersion(project, stageOf(run)), { ...extra, ...baseOf(run) });
  await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, next, run.id));
  await startRun(next);
  return next;
}

// Subtitle settings changed on the project page: kept on the project for every later subtitles version,
// and with `remake` a subtitles version waiting for review is made again in the new style (no
// corrections needed: the worker reuses the transcription and only draws it again).
export async function setSubtitleStyle(user, project, raw, { remake = false } = {}) {
  const subtitles = cleanSubtitles(raw, Date.now());
  const saved = await update(`projects/${project.id}.json`, (p) => ({ ...p, settings: { ...(p.settings || {}), subtitles }, updated_at: Date.now() }), `app: subtitle style ${project.id}`);
  if (!remake) return { project: saved, run: null };
  const cutRun = await trackRun(project, "base").then((x) => x.run).catch(() => null);
  if (cutRun && cutRun.status === "review" && cutRun.result && cutRun.result.with_subtitles) {
    // the cut stays as it is; its subtitles are drawn again in the new style, with the lines typed so far
    const { runs } = await trackRun(project, "base");
    const corr = (await correctionsOf(cutRun.id)).filter((c) => c.line);
    const next = newRun(project, user, await nextVersion(project, "cut"), { prev_run_id: cutRun.id, restyle: true, with_subtitles: true, corrections: corrOf(corr), ...(cutRun.hand ? { hand: cutRun.hand } : {}) });
    await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, next, cutRun.id));
    await startRun(next);
    return { project: saved, run: next };
  }
  const { run, runs } = await trackRun(project, "subtitles").catch(() => ({}));
  if (!run || stageOf(run) !== "subtitles" || run.status !== "review") throw new HttpError(409, "a new version in this style can be made while a subtitles version waits for review; the style is saved for the next one");
  const corr = await correctionsOf(run.id);
  const next = newRun(project, user, await nextVersion(project, stageOf(run)), {
    stage: "subtitles",
    prev_run_id: run.id,
    restyle: true,
    ...baseOf(run),
    corrections: corr.map((c) => ({ id: c.id, out: c.out, out_s: c.out_s, note: c.note, author_id: c.author_id, images: c.images || [], general: !!c.general, ...(c.line ? { line: c.line, before: c.before, text: c.text } : {}) })),
  });
  await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, next, run.id));
  await startRun(next);
  return { project: saved, run: next };
}

// The motion graphics look changed on a graphics project (Hamed, Nov 11 2026): kept on the project for every later
// graphics version, and with `remake` a graphics version waiting for review is planned again in the new look
// (a fresh plan with still frames to approve, as the first one was; nothing is rendered before that approval).
export async function setGraphicsTemplate(user, project, template, { remake = false } = {}) {
  if (!TEMPLATE_ID.test(String(template || ""))) throw new HttpError(400, "unknown template");
  const saved = await update(`projects/${project.id}.json`, (p) => ({ ...p, settings: { ...(p.settings || {}), graphics: { ...((p.settings || {}).graphics || {}), template: String(template) } }, updated_at: Date.now() }), `app: graphics template ${project.id}`);
  if (!remake) return { project: saved, run: null };
  const { run, runs } = await trackRun(project, "graphics").catch(() => ({}));
  if (!run || stageOf(run) !== "graphics" || !["review", "failed"].includes(run.status)) throw new HttpError(409, "a new plan in this template can be made while a graphics version waits for review; the template is saved for the next one");
  const next = newRun(project, user, await nextVersion(project, stageOf(run)), { stage: "graphics", step: "plan", ...baseOf(run) });
  await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, next, run.id));
  await startRun(next);
  return { project: saved, run: next };
}

// Which file a later stage starts from (Hamed, Dec 23 2026: «تو هر مرحله امکان بازگشت به مرحلهٔ قبلی و شروع
// از ورژن قبلی رو همیشه بذار»). The worker used to take the newest approved cut and the newest approved
// subtitles, so once the project had moved on there was no going back to an earlier version. Now every
// subtitles or graphics run names its starting point as `base`: { cut: <the cut, dub or twin run> } and, for
// graphics after subtitles, { subtitles: <that run> } (english-sugimotovisa stage_source). A run without
// `base` (made before this) is read by the worker the old way.
// Whether a subtitles or graphics version was made from this base version: by the base it names, or (made
// before versions named one) by being started after the base was approved and after the last time the project
// went back to an earlier version.
function onBase(r, base, project) {
  if (!r || !base) return false;
  if (r.base && r.base.cut) return r.base.cut === base.id;
  if (r.base) return false;
  const approvedAt = (base.approval && base.approval.at) || 0;
  return r.created_at > approvedAt && r.created_at > ((project.reopened && project.reopened.at) || 0);
}
// a later version of the same stage starts from the same place
// The next version number of a step: one past its highest (a version taken back from further down the list
// must not give its successor the number of one that already exists).
async function nextVersion(project, stage) {
  const runs = await runsOf(project.id);
  return 1 + Math.max(0, ...runs.filter((r) => stageOf(r) === stage).map((r) => r.version || 0));
}
const baseOf = (run) => (run && run.base ? { base: run.base } : {});

// The steps that can start now. Subtitles and motion graphics run side by side (Hamed, Dec 23 2026), each from
// the approved base (cut, dub or twin): a step is offered when its track has no version made from that base, or
// none at all, and is not being made right now. A project that started at subtitles is its own base (its
// footage, finished): motion graphics can start beside it at once. One that started at graphics has no other step.
export function nextStages(runs, project) {
  // EDITING_STAGES=on once english-sugimotovisa's worker knows the stages (video_stages.py); an older
  // worker would read a subtitles run as a cut and cut the raw footage again
  if (process.env.EDITING_STAGES !== "on") return [];
  const start = project.start || "cut";
  if (start === "graphics") return [];
  const cur = tracksOf(project, runs);
  const base = runs.find((r) => r.id === cur.base);
  const ready = base && base.status === "approved" && base.delivery;
  const out = [];
  for (const st of ["subtitles", "graphics"]) {
    if (st === start) continue;
    const t = runs.find((r) => r.id === cur[st]);
    if (t && ACTIVE.includes(t.status)) continue;
    if (start === "subtitles") {
      if (!t) out.push(st);
      continue;
    }
    if (!ready) continue;
    // a cut made with its subtitles (cut + subtitles together) needs no subtitles step
    if (st === "subtitles" && base.result && base.result.with_subtitles) continue;
    if (!onBase(t, base, project)) out.push(st);
  }
  return out;
}

// A twin video made again from an edited script (the project page): the next version of the twin stage,
// voiced and drawn from that text. Costs a HeyGen render, so only from a version that is in review or approved.
export async function remakeTwin(user, project, script) {
  const text = String(script || "").trim().slice(0, 12000);
  if (text.length < 40) throw new HttpError(400, "the script is empty or too short");
  const { run, runs } = await trackRun(project, "base");
  if (stageOf(run) !== "twin") throw new HttpError(409, "this project has moved on from the twin video; start a new one from the topic");
  if (!["review", "approved"].includes(run.status)) throw new HttpError(409, "the latest version is still being made, or stopped: continue it first");
  const next = newRun(project, user, await nextVersion(project, stageOf(run)), { stage: "twin", prev_run_id: run.id, script: text });
  await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, next, run.id));
  await startRun(next);
  return next;
}

const TEMPLATE_ID = /^[a-z0-9-]{1,30}$/;

export async function startStage(user, project, stage, { template } = {}) {
  if (!["subtitles", "graphics"].includes(stage)) throw new HttpError(400, "unknown stage");
  const runs = await runsOf(project.id);
  if (!nextStages(runs, project).includes(stage)) throw new HttpError(409, "this step can start once the version before it is approved");
  const cur = tracksOf(project, runs);
  const baseRun = runs.find((r) => r.id === cur.base && r.status === "approved" && r.delivery);
  const subs = runs.find((r) => r.id === cur.subtitles && r.status === "approved" && r.delivery);
  // where the step starts (english-sugimotovisa base_run): the approved base and, for graphics, the approved
  // subtitles of that same base when there are some (their corrected words; graphics draws its own subtitles)
  const base = {
    ...(baseRun ? { cut: baseRun.id } : {}),
    ...(stage === "graphics" && subs && (!baseRun || onBase(subs, baseRun, project)) ? { subtitles: subs.id } : {}),
  };
  const next = newRun(project, user, await nextVersion(project, stage), { stage, step: stage === "graphics" ? "plan" : "", base });
  // the look picked under "Next step" goes on the project, where the worker reads it for every graphics run
  const look = stage === "graphics" && TEMPLATE_ID.test(String(template || "")) ? String(template) : null;
  await update(`projects/${project.id}.json`, (p) => {
    const settings = look ? { ...(p.settings || {}), graphics: { ...((p.settings || {}).graphics || {}), template: look } } : p.settings;
    return { ...pointTo(p, runs, next, cur[stage] || null), ...(settings ? { settings } : {}) };
  });
  await startRun(next);
  return next;
}

// Hamed approves everything; a member he ticked "may approve" on the Team page approves any project shared
// with them (Hamed, 5 Nov 2026: Farhad reviewed a project Hamed had made and could not approve it, so he
// edited the video by hand instead). The caller has already loaded the project for this user (canSee).
export function canApprove(user, project, owner) {
  if (isAdmin(user)) return true;
  return !!user.may_approve_own;
}

// Approval needs the latest version in review: the review step cannot be skipped. The worker then
// moves the full file to Drive. Nothing is posted anywhere from this section.
// who approves a subtitles version that needs no check (newRun's auto_approve)
const AUTO = { id: "auto", name: "auto", role: "auto" };
export async function approve(user, project, runId, owner) {
  if (user !== AUTO && !canApprove(user, project, owner)) throw new HttpError(403, "Hamed approves this project");
  const { run } = await trackRun(project, runId);
  if (run.id !== runId) throw new HttpError(409, "only the latest version of a step can be approved");
  if (run.status !== "review") throw new HttpError(409, "this version is not waiting for review");
  if (run.step === "plan") return approvePlan(user, project, run);
  // a subtitles version is reviewed on its preview and burned at full quality once approved (full_on_approval)
  if (!run.result || !(run.result.full || run.result.full_on_approval)) throw new HttpError(409, "this version has no full-quality file on Drive; connect Drive and make a new version");
  await update(`runs/${run.id}.json`, (r) => {
    if (r.status !== "review") throw new HttpError(409, "this version changed; reload the page");
    return { ...r, status: "delivering", stage_note: r.result && !r.result.full ? "making the full-quality file" : "copying the full-quality file to Drive", approval: { by: user.id, at: Date.now() }, error: "", updated_at: Date.now() };
  }, `app: approve ${run.id}`);
  try {
    await dispatch(run.id, "deliver", stageOf(run));
  } catch (e) {
    await update(`runs/${run.id}.json`, (r) => ({ ...r, status: "review", approval: null, error: String(e.message || e), updated_at: Date.now() }));
    throw new HttpError(502, String(e.message || e));
  }
}

// Back to editing (Farhad, Dec 12 2026: «اگه یه ویدیویی رو تایید نهایی دادیم و بعد خواستیم برشش رو دوباره
// ادیت بزنیم، گزینه‌ای برای برگشت به ادیت داشته باشه»; Hamed, Dec 23 2026: «تو هر مرحله هم امکان بازگشت به
// مرحله قبلی و شروع از ورژن قبلی رو همیشه بذار»): any version that reached review, approved or not, of any
// step, goes back to review and becomes the project's latest version again, so corrections and the hand
// editor work on it and it is approved again like any version. A graphics plan only while it was never
// approved (an approved plan was rendered: take the render back instead). Its file in Drive stays where it
// is (calendar cards and continued projects keep working); what was made after it stays in the history, and
// later steps are offered again once it is approved (`reopened` in nextStages). Anyone the project is shared
// with may do it: approving the result stays with the approvers.
export const REOPEN_STAGES = ["cut", "dub", "twin", "subtitles", "graphics"];
function reachedReview(r) {
  if (!r || !REOPEN_STAGES.includes(stageOf(r)) || !r.result) return false;
  if (r.step === "plan") return r.status === "review";
  return r.status === "approved" || r.status === "review";
}
async function moveTo(user, project, runId) {
  checkId("r", runId);
  const runs = await runsOf(project.id);
  const run = runs.find((r) => r.id === runId);
  if (!run) throw new HttpError(404, "no such version");
  const cur = tracksOf(project, runs);
  const current = runs.find((r) => r.id === cur[trackOf(run)]);
  if (current && ACTIVE.includes(current.status)) throw new HttpError(409, "a version of this step is being made right now; wait until it is done");
  return { runs, run, current, stage: stageOf(run), at: Date.now() };
}
export async function reopen(user, project, runId) {
  const { runs, run, current, stage, at } = await moveTo(user, project, runId);
  if (!reachedReview(run)) throw new HttpError(409, "this version cannot be taken back to editing");
  if (current && current.id === run.id && run.status === "review") throw new HttpError(409, "this version is already being edited");
  await update(`runs/${run.id}.json`, (r) => {
    if (r.status !== run.status) throw new HttpError(409, "this version changed; reload the page");
    // approve_on_review is spent: a version brought back is approved again by a person
    return { ...r, status: "review", stage_note: "", error: "", reopened: { by: user.id, at, approval: r.approval || null }, approval: null, approve_on_review: null, updated_at: at };
  }, `app: back to editing ${run.id}`);
  await update(`projects/${project.id}.json`, (p) => ({
    ...pointTo(p, runs, run, current ? current.id : null),
    ...(trackOf(run) === "base" ? { reopened: { stage, run_id: run.id, by: user.id, at } } : {}),
  }));
  return run.id;
}

// Continue from an approved version (Hamed, Dec 23 2026: «وقتی تو مرحله موشن گرافیکس هستی امکانش رو داشته باشی
// دوباره بیای رو کات اولیه … و بگی من با یه ورژن جدید می‌خوام ساب تایتل فقط بزنم»): an approved cut, dub, twin or
// subtitles version, any of them, becomes the project's latest version as it is (still approved, nothing is made
// again), so «Next step» offers the steps after it once more and they start from that file (`base`). What was
// made after it stays in the history and in Drive.
export const CONTINUE_STAGES = ["cut", "dub", "twin", "subtitles"];
export async function continueFrom(user, project, runId) {
  const { runs, run, current, stage, at } = await moveTo(user, project, runId);
  if (!CONTINUE_STAGES.includes(stage) || run.status !== "approved" || !run.delivery) throw new HttpError(409, "only an approved cut, dub or subtitles version can be continued from");
  if (current && current.id === run.id) throw new HttpError(409, "the project already continues from this version");
  await update(`projects/${project.id}.json`, (p) => ({
    ...pointTo(p, runs, run, current ? current.id : null),
    ...(trackOf(run) === "base" ? { reopened: { stage, run_id: run.id, by: user.id, at, how: "continue" } } : {}),
  }));
  return run.id;
}

// Approved from the hand editor (Hamed, Dec 23 2026: «وقتی که اپروو رو می‌زنیم که این کات رو من داخل ادیتور قبول
// دارم، بعد از اینکه ادیت کردیم دیگه مستقیم فایل رو آماده کن»): a version an approver made with «Make and approve»
// carries `approve_on_review` and is approved the moment it reaches review, by that person, so its full-quality
// file goes to Drive without a second tap. It still reaches review first (the worker's checks run and its preview
// stays on the page). Called when the worker reports the run (lib/editing/notify.js) and, in case that call was
// lost, whenever the project is read. Never throws.
export async function autoApprove(project, runs) {
  try {
    const cur = tracksOf(project, runs || []);
    const ids = [cur.base, cur.subtitles];
    let done = false;
    for (const run of (runs || []).filter((r) => ids.includes(r.id))) {
      if (run.status !== "review" || run.reopened || run.step === "plan") continue;
      if (run.approve_on_review) {
        const by = run.approve_on_review.by;
        const user = by ? (await get(`users/${by}.json`))?.data : null;
        if (!user || !canApprove(user, project)) continue;
        await approve(user, project, run.id);
        done = true;
      } else if (run.auto_approve && stageOf(run) === "subtitles" && !run.error) {
        // a delivery that failed comes back to review with its error: a person approves it again, never a loop
        await approve(AUTO, project, run.id);
        done = true;
      }
    }
    return done;
  } catch (e) {
    console.log(`[editing] approve on review of ${project.id}: ${e.message || e}`);
    return false;
  }
}

// An approved graphics plan is rendered as it was shown (the storyboard the stills were drawn from).
async function approvePlan(user, project, plan) {
  await update(`runs/${plan.id}.json`, (r) => {
    if (r.status !== "review") throw new HttpError(409, "this version changed; reload the page");
    return { ...r, status: "approved", stage_note: "", approval: { by: user.id, at: Date.now() }, updated_at: Date.now() };
  }, `app: approve plan ${plan.id}`);
  const render = newRun(project, user, plan.version, { stage: "graphics", step: "render", plan_run_id: plan.id, prev_run_id: plan.id, ...baseOf(plan) });
  const runs = await runsOf(project.id);
  await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, render, plan.id));
  await startRun(render);
}

// ---- hand editor ---------------------------------------------------------------------------------
// The CapCut-style editor (Hamed, 29 Oct 2026; app/editing/p/[id]/edit) works on the latest cut
// version's preview and sends a cut list in that version's own seconds: the pieces to keep in their
// new order, each with a speed, and pictures laid over the video. It becomes the next version, made by
// english-sugimotovisa's worker (scripts/hand_edit.py) from the original footage at full quality and
// reviewed like any other version. The automatic cut's rules are not touched: this is a person's edit.

const MAX_PIECES = 400;
const MAX_OVERLAYS = 10;
const MAX_OVERLAY_BYTES = 4 * 1024 * 1024;
const num = (v) => (typeof v === "number" && isFinite(v) ? v : NaN);

// A cut whose subtitles were made with it, or by the Subtitles step on it, keeps subtitles in the next version
function subsOfCut(run, runs) {
  const own = run.result && run.result.with_subtitles;
  const step = (runs || []).some((r) => stageOf(r) === "subtitles" && r.base && r.base.cut === run.id && ["review", "approved", ...ACTIVE].includes(r.status));
  return own || step || run.with_subtitles ? { with_subtitles: true } : {};
}

export async function handEdit(user, project, body) {
  const { run, runs } = await trackRun(project, "base");
  if (body.run_id !== run.id) throw new HttpError(409, "a newer version exists; reload the page");
  // the editor opens on the current cut whether it waits for review or was approved (Hamed, Dec 23 2026: changes
  // are made in the editor, «همون کاری که مثلا تو کپکات انجام میشه»); either way the result is the next version
  if (stageOf(run) !== "cut" || !["review", "approved"].includes(run.status)) throw new HttpError(409, "the editor works on the current cut version");
  // On the original (Hamed, 4 Nov 2026): the pieces are seconds of the whole original footage, played
  // from the worker's light copy of it, so a clip may reach into what the automatic cut removed.
  const onSource = body.basis === "source";
  const sp = project.source_preview || {};
  const dur = onSource ? sp.duration || (run.result && run.result.source && run.result.source.duration) : run.result && run.result.output_s;
  if (onSource && !sp.id) throw new HttpError(409, "the original footage is not ready for the editor yet");
  if (!dur || (!onSource && !run.result.preview)) throw new HttpError(409, "this version has no preview to edit");
  const raw = Array.isArray(body.pieces) ? body.pieces : [];
  if (!raw.length || raw.length > MAX_PIECES) throw new HttpError(400, `keep between 1 and ${MAX_PIECES} pieces`);
  const pieces = raw.map((p, i) => {
    const a = num(p && p.in), b = num(p && p.out), sp = num(p && p.speed);
    if (!(a >= 0 && b > a + 0.04 && b <= dur + 0.1)) throw new HttpError(400, `piece ${i + 1} is outside ${onSource ? "the original footage" : "this version"}`);
    if (!(sp >= 0.1 && sp <= 100)) throw new HttpError(400, `piece ${i + 1}: speed must be between 0.1x and 100x`);
    return { in: Math.round(a * 1000) / 1000, out: Math.round(Math.min(b, dur) * 1000) / 1000, speed: Math.round(sp * 100) / 100, ...voiceOf(p) };
  });
  const length = pieces.reduce((t, p) => t + (p.out - p.in) / p.speed, 0);
  const rawOv = Array.isArray(body.overlays) ? body.overlays : [];
  if (rawOv.length > MAX_OVERLAYS) throw new HttpError(400, `at most ${MAX_OVERLAYS} pictures over the video`);
  const pictures = [];
  const overlays = rawOv.map((o, i) => {
    const m = String((o && o.image) || "").match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw new HttpError(400, `picture ${i + 1} could not be read`);
    const buf = Buffer.from(m[2], "base64");
    if (buf.length > MAX_OVERLAY_BYTES) throw new HttpError(400, `picture ${i + 1} is too large`);
    const png = m[1] === "png";
    if (png ? buf.readUInt32BE(0) !== 0x89504e47 : buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, `picture ${i + 1} is not a picture`);
    const start = num(o.start), end = num(o.end), x = num(o.x), y = num(o.y), width = num(o.width);
    if (!(start >= 0 && end > start + 0.1 && start < length)) throw new HttpError(400, `picture ${i + 1} is outside the video`);
    if (!(x >= -1 && x <= 2 && y >= -1 && y <= 2 && width >= 0.02 && width <= 3)) throw new HttpError(400, `picture ${i + 1} is placed outside the frame`);
    pictures.push({ buf, ext: png ? "png" : "jpg" });
    return { name: String(o.name || "").slice(0, 80), start: Math.round(start * 1000) / 1000, end: Math.round(Math.min(end, length) * 1000) / 1000,
      x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000, width: Math.round(width * 10000) / 10000 };
  });
  // «Make and approve» in the editor: an approver's own edit is approved as soon as it reaches review (autoApprove)
  const approveIt = body.approve === true && canApprove(user, project);
  const next = newRun(project, user, await nextVersion(project, stageOf(run)), { prev_run_id: run.id, hand: { base_run_id: run.id, ...(onSource ? { basis: "source" } : {}), pieces, overlays }, ...withSubs(project), ...subsOfCut(run, runs), ...subtitleEditsFrom(body), ...(approveIt ? { approve_on_review: { by: user.id, at: Date.now() } } : {}) });
  for (const [i, p] of pictures.entries()) {
    const path = `overlays/${next.id}-${i + 1}.${p.ext}`;
    await putShot(path, p.buf, `app: picture ${i + 1} for ${next.id}`);
    overlays[i].image = path;
  }
  await update(`projects/${project.id}.json`, (p) => pointTo(p, runs, next, run.id));
  await startRun(next);
  await clearDraft(project, next.id);
  return next;
}

// What the hand editor opens on: the worker's light copy of the whole original footage and the version's
// own cut as clips in the original's seconds (its joins.json "keep", with each range's speed when the
// version was itself made by hand). `ready` false while the copy is still being made.
export async function editorBase(project, runId) {
  checkId("r", runId);
  const rec = await get(`runs/${runId}.json`);
  if (!rec || rec.data.project_id !== project.id) throw new HttpError(404, "not found");
  const sp = project.source_preview || {};
  let pieces = [];
  const text = await getWorkText(`runs/${runId}/work/joins.json`).catch(() => null);
  if (text) {
    try {
      const j = JSON.parse(text);
      const speeds = Array.isArray(j.speed) ? j.speed : [];
      pieces = (j.keep || []).map(([a, b], i) => ({ in: Number(a), out: Number(b), speed: Number(speeds[i]) || 1 })).filter((p) => p.out > p.in);
    } catch (_) {}
  }
  return {
    ready: !!sp.id,
    error: sp.error || "",
    requested_at: sp.requested_at || 0,
    duration: sp.duration || (rec.data.result && rec.data.result.source && rec.data.result.source.duration) || 0,
    pieces,
  };
}

// Asks the worker for the light copy of the original (made with every new cut; projects cut before it
// existed get it on request). Asked again only after 20 minutes, or after a failure.
export async function requestSourcePreview(project) {
  const sp = project.source_preview || {};
  if (sp.id) return sp;
  if (sp.requested_at && !sp.error && Date.now() - sp.requested_at < 20 * 60 * 1000) return sp;
  const { run } = await trackRun(project, "base");
  const next = { requested_at: Date.now() };
  await update(`projects/${project.id}.json`, (p) => ({ ...p, source_preview: next }));
  try {
    await dispatch(run.id, "proxy", stageOf(run));
  } catch (e) {
    await update(`projects/${project.id}.json`, (p) => ({ ...p, source_preview: { error: String(e.message || e), failed_at: Date.now() } }));
    throw new HttpError(502, String(e.message || e));
  }
  return next;
}

// ---- the hand editor's saved edit (Hamed, 5 Nov 2026: "like CapCut: every edit is saved as I go; I
// leave, come back and carry on, and make the export only when the edit is done") ---------------------
// One edit per project, `drafts/<project id>.json` on editing-data: the clips (in the original's seconds
// when basis is "source", which stays true whatever version comes next) and the pictures over the
// video, whose files sit beside it as drafts/<project id>/<key>.<ext> and are sent once each.
const MAX_DRAFT_SEGS = 400, MAX_DRAFT_OVS = 10;
const draftPath = (project) => `drafts/${project.id}.json`;

export async function getDraft(project, runId) {
  const rec = await get(draftPath(project));
  const d = rec && rec.data;
  if (!d || d.cleared_at || !Array.isArray(d.segs)) return null;
  // an edit made on one version's own preview means nothing on another version
  if (d.basis !== "source" && runId && d.base_run_id !== runId) return null;
  return d;
}

export async function saveDraft(user, project, body) {
  const segs = Array.isArray(body.segs) ? body.segs.slice(0, MAX_DRAFT_SEGS + 1) : [];
  const ovs = Array.isArray(body.ovs) ? body.ovs.slice(0, MAX_DRAFT_OVS + 1) : [];
  if (!segs.length || segs.length > MAX_DRAFT_SEGS) throw new HttpError(400, "an edit keeps between 1 and " + MAX_DRAFT_SEGS + " pieces");
  if (ovs.length > MAX_DRAFT_OVS) throw new HttpError(400, "at most " + MAX_DRAFT_OVS + " pictures over the video");
  const n = (x) => Math.round(Number(x) * 1000) / 1000;
  const draft = {
    project_id: project.id,
    base_run_id: String(body.base_run_id || ""),
    basis: body.basis === "source" ? "source" : "version",
    segs: segs.map((s) => ({ id: Math.trunc(Number(s.id)) || 0, in: n(s.in), out: n(s.out), speed: n(s.speed) || 1, ...voiceOf(s) })),
    ovs: ovs.map((o) => ({
      id: Math.trunc(Number(o.id)) || 0, img: String(o.img || "").slice(0, 40), name: String(o.name || "").slice(0, 80), ar: n(o.ar) || 1,
      start: n(o.start), len: n(o.len), x: n(o.x), y: n(o.y), w: n(o.w),
    })),
    images: body.images && typeof body.images === "object" ? Object.fromEntries(Object.entries(body.images).slice(0, MAX_DRAFT_OVS * 3).filter(([k, v]) => /^i\d{1,6}-[a-z0-9]{6,12}$/.test(k) && /^drafts\/p-[a-f0-9]{12}\/i\d{1,6}-[a-z0-9]{6,12}\.(png|jpg)$/.test(v))) : {},
    // subtitle lines typed in the editor so far, by line number of the version it was opened on
    subs: body.subs && typeof body.subs === "object" ? Object.fromEntries(Object.entries(body.subs).slice(0, 400).filter(([k]) => /^\d{1,4}$/.test(k)).map(([k, v]) => [k, String(v || "").replace(/[\r\n]+/g, " ").slice(0, 4000)])) : {},
    saved_at: Date.now(),
    saved_by: user.id,
  };
  const msg = `app: hand edit saved for ${project.id}`;
  if (await get(draftPath(project))) await update(draftPath(project), () => draft, msg);
  else await put(draftPath(project), draft, null, msg).catch(() => update(draftPath(project), () => draft, msg));
  return { saved_at: draft.saved_at };
}

// A picture over the video, kept once; its key is the editor's own name for it.
export async function saveDraftImage(project, key, image) {
  if (!/^i\d{1,6}-[a-z0-9]{6,12}$/.test(String(key || ""))) throw new HttpError(400, "bad picture name");
  const m = String(image || "").match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new HttpError(400, "the picture could not be read");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MAX_OVERLAY_BYTES) throw new HttpError(400, "the picture is too large");
  const path = `drafts/${project.id}/${key}.${m[1] === "png" ? "png" : "jpg"}`;
  await putShot(path, buf, `app: picture for the hand edit of ${project.id}`);
  return path;
}

export async function draftImage(project, key) {
  const d = await getDraft(project);
  const path = d && d.images && d.images[key];
  if (!path || !path.startsWith(`drafts/${project.id}/`)) throw new HttpError(404, "not found");
  const buf = await getShot(path);
  if (!buf) throw new HttpError(404, "not found");
  return { buf, type: path.endsWith(".png") ? "image/png" : "image/jpeg" };
}

// Once the edit became a version it is not offered again.
async function clearDraft(project, runId) {
  await update(draftPath(project), (d) => ({ ...(d || {}), cleared_at: Date.now(), cleared_by_run: runId }), `app: hand edit of ${project.id} made into a version`).catch(() => {});
}

// The preview a version's editor plays: its Drive id, for this project only.
// A clip's voice in the hand editor, as Premiere's Pitch Shifter (Hamed, 28 Dec 2026: «pitch shifter options of voice like
// what we have in premiere to apply on voice when we have higher speed», then «i need something like this» with a
// screenshot of Premiere's panel): on/off (`ps`), semitones -12..12 and cents -100..100 (`shift` = their sum in
// semitones, 0 when off), precision low | medium | high, and with «Use appropriate default settings» off (`auto`) the
// engine's window and transients, which stand where Premiere has Splicing Frequency and Overlapping; plus the pitch
// following the speed and the formants. english-sugimotovisa's hand_edit.py renders them (`voice_filter`). Drafts and
// versions from before the presets carried `shift` alone; the editor has the same function.
export function voiceOf(p) {
  const x = p || {}, one = (v, list, d) => (list.includes(v) ? v : d);
  const clampI = (v, a, b) => Math.max(a, Math.min(b, Math.round(Number(v) || 0)));
  const old = x.semi === undefined && x.cent === undefined, sh = Number(x.shift) || 0;
  const semi = clampI(old ? sh : x.semi, -12, 12), cent = clampI(old ? (sh - Math.round(sh)) * 100 : x.cent, -100, 100);
  const ps = x.ps === undefined ? true : !!x.ps, auto = x.auto === undefined ? true : !!x.auto;
  const win = auto ? "standard" : one(x.win || x.window, ["short", "standard", "long"], "standard");
  const trans = auto ? "crisp" : one(x.trans || x.transients, ["crisp", "mixed", "smooth"], "crisp");
  return {
    pitch: !!x.pitch, ps, semi, cent, shift: ps ? Math.round((semi + cent / 100) * 100) / 100 : 0, formant: x.formant !== false,
    prec: one(x.prec, ["low", "medium", "high"], "high"), auto, window: win, transients: trans,
  };
}

export async function previewOf(project, runId) {
  if (runId === "source") {
    const sp = project.source_preview || {};
    if (!sp.id) throw new HttpError(404, "the original footage is not ready for the editor yet");
    return sp.id;
  }
  checkId("r", runId);
  const rec = await get(`runs/${runId}.json`);
  if (!rec || rec.data.project_id !== project.id) throw new HttpError(404, "not found");
  const pv = rec.data.result && rec.data.result.preview;
  if (!pv || !pv.id) throw new HttpError(404, "this version has no preview");
  return pv.id;
}

// ---- a voice for a voice-only motion graphics project -----------------------------------------------
// Recorded in the browser or chosen from the device (Hamed, Nov 4 2026: "a section to add a voice to
// build a motion with, without any video"); kept on editing-data, where the worker reads it.
const MAX_VOICE_BYTES = 20 * 1024 * 1024;
const VOICE_EXT = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "video/mp4": "m4a", "video/webm": "webm" };

export async function storeVoice(file) {
  if (!file || typeof file.arrayBuffer !== "function") throw new HttpError(400, "no recording came with the request");
  const type = String(file.type || "").split(";")[0].toLowerCase();
  const named = (String(file.name || "").match(/\.(webm|m4a|mp4|ogg|mp3|wav|aac)$/i) || [])[1];
  const ext = VOICE_EXT[type] || (named && (named.toLowerCase() === "mp4" ? "m4a" : named.toLowerCase()));
  if (!ext) throw new HttpError(400, "this file is not a voice recording the worker can read (use m4a, mp3, wav, ogg or webm)");
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length < 1000) throw new HttpError(400, "the recording is empty");
  if (buf.length > MAX_VOICE_BYTES) throw new HttpError(400, "the voice file is larger than 20 MB");
  const path = `voices/${newId("v")}.${ext}`;
  await putShot(path, buf, "app: a voice for motion graphics");
  return path;
}

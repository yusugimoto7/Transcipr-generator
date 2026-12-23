// Video Editing on the team's phones (lib/push). The versions are made by the worker in
// english-sugimotovisa, which tells this app each time a run changes; the app reads the run itself
// from the data branch (so the call needs no secret: it can only make the app look) and sends one
// notification per run and state, remembered as notified/<run id>-<state>.json.

import { get, put, refresh, ConflictError } from "./store";
import { notify } from "../push";
import { canSee, stageOf, checkId, autoApprove } from "./projects";
import { accessOf } from "./access";
import { getEntry, saveMaterial } from "../workspace";

// A twin video is asked for on a topic and made as a project: what happens to it is written back to
// the topic's "video" material, so the topic page shows it ready (or stopped) with a link to the project.
async function tellTopic(project, run) {
  if (!project.topic_key || stageOf(run) !== "twin") return;
  const entry = await getEntry(project.topic_key).catch(() => null);
  if (!entry || !entry.topic) return;
  const prev = entry.materials.video || {};
  // a report about an older project must not overwrite a newer request on the same topic
  if (prev.project_id && prev.project_id !== project.id) return;
  const r = run.result || {};
  const file = run.status === "approved" && run.delivery ? run.delivery.view : r.preview ? r.preview.view : "";
  await saveMaterial("video", entry.topic, {
    status: run.status === "failed" ? "failed" : "done",
    request_id: prev.request_id || "",
    request: prev.request || null,
    requested_at: prev.requested_at || 0,
    requested_by: prev.requested_by || "",
    project_id: project.id,
    video_url: file || prev.video_url || "",
    page_url: `/editing/p/${project.id}`,
    duration: Number(r.output_s) || prev.duration || 0,
    error: run.status === "failed" ? String(run.error || "the editing machine stopped").slice(0, 500) : "",
    updated_at: Date.now(),
  }).catch(() => {});
}

const STAGE = { cut: ["برش", "Cut"], dub: ["دوبله", "Dub"], twin: ["ویدیوی توین", "Twin video"], subtitles: ["زیرنویس", "Subtitles"], graphics: ["موشن‌گرافیک", "Motion graphics"] };
const WORTH = ["review", "failed", "approved"];

function versionName(run, i) {
  const st = stageOf(run);
  if (st === "graphics" && run.step === "plan") return i ? `Graphics plan ${run.version}` : `طرح موشن‌گرافیک نسخهٔ ${run.version}`;
  return i ? `${STAGE[st][1]} version ${run.version}` : `${STAGE[st][0]} نسخهٔ ${run.version}`;
}

export async function runChanged(runId) {
  checkId("r", runId);
  refresh();
  const run = (await get(`runs/${runId}.json`))?.data;
  if (!run || !WORTH.includes(run.status)) return { sent: 0, why: "nothing to tell" };
  const project = (await get(`projects/${run.project_id}.json`))?.data;
  if (!project) return { sent: 0, why: "no project" };
  // made with «Make and approve» in the hand editor: approved now, and told when it is in Drive, not as a review
  if (run.status === "review" && (run.approve_on_review || run.auto_approve) && (await autoApprove(project, [run]))) return { sent: 0, why: "approved on arrival" };
  try {
    await put(`notified/${runId}-${run.status}.json`, { at: Date.now() }, null, `app: notified ${runId} ${run.status}`);
  } catch (e) {
    if (e instanceof ConflictError) return { sent: 0, why: "already told" };
    throw e;
  }
  await tellTopic(project, run);
  const v = [versionName(run, 0), versionName(run, 1)];
  const title = {
    review: [`${v[0]} آمادهٔ بازبینی است`, `${v[1]} is ready for review`],
    failed: [`${v[0]} متوقف شد؛ می‌شه ادامه داد`, `${v[1]} stopped; it can be continued`],
    approved: [`${v[0]} تأیید شد و در Drive است`, `${v[1]} approved, in Drive`],
  }[run.status];
  const users = new Map();
  const allow = async (uid) => {
    if (!users.has(uid)) users.set(uid, (await get(`users/${uid}.json`).catch(() => null))?.data || null);
    const u = users.get(uid);
    return !!u && accessOf(u).includes("editing") && canSee(u, project);
  };
  const sent = await notify([project.owner_id, run.requested_by, ...(((project.access || {}).team === false && project.access.members) || [])], {
    title,
    body: project.title + (run.status === "failed" && run.error ? "\n" + String(run.error).slice(0, 200) : ""),
    url: `/editing/p/${project.id}`,
    tag: "run-" + runId,
  }, { allow });
  return { sent };
}

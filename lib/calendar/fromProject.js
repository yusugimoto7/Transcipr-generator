// A Video Editing project's approved video as a calendar card (Hamed, Dec 4 2026: «یه دکمه برای add to
// content calendar که تو هر مرحله‌ای که خواستن این ویدیو با تاپیکش بتونه وارد کانتنت کلندر بشه و بر
// اساس ساب‌تایتلی که زدی کپشن مرتبطش رو تهیه کنه»). Any approved stage — the cut, the dub, the
// subtitled file, the motion graphics — becomes a draft Reel card with the file in Drive as its media.
//
// The caption is the version's own (the project page's caption section, `lib/editing/captions.js`, as
// it was written or typed there), else written now the same way from what the video SAYS. A model call
// takes seconds, so the card is made at once with the caption marked as being written,
// and the caption is put on it when ready; a person can still edit it, and Hamed approves the card as
// always before anything is posted.

import { list } from "../editing/store";
import { loadProject, runsOf, approvedFiles, STAGES } from "../editing/projects";
import { listBoards, getBoard, addCard, editCard, postStatus, HttpError } from "./model";
import { captionForCard, langOf } from "../editing/captions";

const WRITING = "…در حال نوشتن کپشن از روی زیرنویس ویدیو";

// The cards already made from this project, by run.
export async function cardsForProject(projectId) {
  const out = [];
  for (const { data: b } of await list("calendar/boards/")) {
    if (b.removed_at) continue;
    for (const c of b.cards) {
      if (c.source && c.source.type === "project" && String(c.source.key || "").startsWith(projectId + ":")) {
        out.push({ board_id: b.id, id: c.id, run_id: c.source.key.split(":")[1] || "", title: c.title, status: postStatus(c), publish_at: c.publish_at });
      }
    }
  }
  return out;
}

export async function addFromProject(user, { project_id, run_id, board_id, publish_at, again = false }) {
  const project = await loadProject(user, String(project_id || ""));
  const runs = await runsOf(project.id);
  const file = approvedFiles(runs).find((f) => f.run_id === run_id) || null;
  if (!file) throw new HttpError(400, "this version is not approved, or its file is not in Drive yet");
  if (!again) {
    const dup = (await cardsForProject(project.id)).find((c) => c.run_id === run_id);
    if (dup) throw new HttpError(409, "this version is already in the content calendar");
  }
  const boards = await listBoards(user);
  const board = await getBoard(board_id || (boards[0] && boards[0].id));
  const target = board.lists.find((l) => l.name === "Hamed check") || board.lists[0];
  const lang = langOf(project, file.stage);
  const wanted = ["reel", project.topic && /\beu|europe|اروپا/i.test(project.topic) ? "eu" : "canada"].filter(Boolean);
  const labels = board.labels.filter((l) => wanted.some((w) => l.name.toLowerCase().includes(w))).map((l) => l.id).slice(0, 3);
  const stageName = STAGES[file.stage] ? STAGES[file.stage][1] : file.stage;
  const card = await addCard(user, board.id, {
    title: `Reel: ${project.title}`.slice(0, 200),
    caption: WRITING,
    description: [
      `Video Editing project «${project.title}», ${stageName} version ${file.version}, approved.`,
      project.topic ? `Topic: ${project.topic}` : "",
      `Project: /editing/p/${project.id}`,
      `The caption was written from the video's subtitles; read it against the video before approving.`,
    ].filter(Boolean).join("\n"),
    media: { kind: "video", url: file.view, project_id: project.id },
    channels: { instagram: { on: true, format: "reel", custom: false, caption: "", ...(lang === "en" ? { account: "alt" } : {}) } },
    list_id: target.id,
    labels,
    publish_at: publish_at || null,
    source: { type: "project", key: `${project.id}:${run_id}`, title: project.title, url: `/editing/p/${project.id}`, made: file.stage },
  });
  // The caption, after the answer: a phone that leaves the page does not stop it.
  (async () => {
    let caption = "";
    try {
      caption = await captionForCard(project, runs, file);
      if (!caption) console.log("[calendar] no subtitles found for", project.id, run_id);
    } catch (e) {
      console.log("[calendar] caption not written:", String(e.message || e).slice(0, 160));
    }
    await editCard(user, board.id, card.id, {
      caption: caption || "",
      ...(caption ? {} : { description: `${card.description}\n\nThe caption could not be written (no subtitles were found for this video); write it by hand.` }),
    }).catch((e) => console.log("[calendar] caption not saved:", String(e.message || e).slice(0, 160)));
  })();
  return { ...card, board_id: board.id };
}


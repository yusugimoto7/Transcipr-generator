// A Video Editing project's approved video as a calendar card (Hamed, Dec 4 2026: «یه دکمه برای add to
// content calendar که تو هر مرحله‌ای که خواستن این ویدیو با تاپیکش بتونه وارد کانتنت کلندر بشه و بر
// اساس ساب‌تایتلی که زدی کپشن مرتبطش رو تهیه کنه»). Any approved stage — the cut, the dub, the
// subtitled file, the motion graphics — becomes a draft Reel card with the file in Drive as its media.
//
// The caption is written from what the video SAYS: the subtitle lines the worker made for it (that
// run's own, else the project's subtitles version, else any version's), never from its title alone.
// A model call takes seconds, so the card is made at once with the caption marked as being written,
// and the caption is put on it when ready; a person can still edit it, and Hamed approves the card as
// always before anything is posted.

import { list, getWorkText } from "../editing/store";
import { loadProject, runsOf, approvedFiles, subtitleLines, stageOf, STAGES } from "../editing/projects";
import { listBoards, getBoard, addCard, editCard, postStatus, HttpError } from "./model";
import { glossaryBlock } from "../glossary";
import { openaiEnabled, openaiRewrite } from "../openai";
import { callClaude } from "../anthropic";
import { cleanText } from "../clean-text";
import { ctaWordOf } from "../sugimoto-voice";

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

// What the video says, as one text: the run's own subtitle lines first, then the project's
// subtitles version, then any version that has them (a cut version usually does).
async function spokenText(project, runs, runId) {
  const order = [runs.find((r) => r.id === runId), ...runs.filter((r) => stageOf(r) === "subtitles" && r.status === "approved").reverse(), ...runs.slice().reverse()].filter(Boolean);
  const tried = new Set();
  for (const r of order) {
    if (tried.has(r.id)) continue;
    tried.add(r.id);
    let lines = [];
    // a twin video says its script, word for word
    if (stageOf(r) === "twin" && r.result && r.result.script) lines = [r.result.script];
    if (stageOf(r) === "subtitles") lines = (await subtitleLines(project, r.id).catch(() => [])).map((l) => l.text);
    if (!lines.length) {
      const txt = await getWorkText(`runs/${r.id}/work/sub/corrected.txt`).catch(() => "");
      if (txt) lines = txt.split("\n").map((l) => l.replace(/\\u00a0/gi, " ").trim()).filter(Boolean);
    }
    const text = lines.join(" ").replace(/\s+/g, " ").trim();
    if (text.length >= 80) return text;
  }
  return "";
}

function captionPrompt({ title, topic, stage, lang, spoken }) {
  const fa = lang !== "en";
  // «کلمهٔ «لیست» رو …» in quotes, or said plainly as in «اگه کلمه BC رو داخل کامنت‌ها بنویسید»
  const word = ctaWordOf(spoken) || ((spoken.match(/کلمه(?:ٔ|‌ی|ی)?\s+([A-Za-z0-9\u0600-\u06FF]{1,20})\s+(?:رو|را)\s+(?:داخل|توی|تو|در|زیر|این پایین)?\s*(?:کامنت|بخش کامنت)/) || [])[1] || "");
  return `You write the Instagram caption of a Reel for Sugimoto Visa, a Persian-language immigration brand (@sugimotovisa) for Iranians aiming for Canada or Europe. The Reel is finished; below is what is SAID in it, taken from its subtitles.

VIDEO: ${title}${topic ? `\nTOPIC: ${topic}` : ""}
VERSION: ${stage}

⛔️ GROUNDING (non-negotiable): every fact in the caption (numbers, dates, programs, rules, who it applies to) must be said in the video's words below. Never add one that is not there, and never correct the video: if something is unclear, leave it out.

Write the caption in ${fa ? "Persian, in the brand's own voice (spoken, direct, short sentences; never «طبق منبع»)" : "English, in the brand's own voice"}:
- line 1: the video's main point as a hook that makes someone stop, with its key figure if the video gives one
- 2 to 4 short lines with the details the video gives, each starting with 🔹
- ${word ? `the comment word the video asks for, exactly «${word}»: ${fa ? `«کلمهٔ «${word}» رو کامنت کن …» with what they get, as the video says it` : `ask them to comment «${word}» for what the video promises`}` : fa ? "one line asking people to comment «مشاوره» if they have a question" : "one line pointing to the link in bio"}
- at most 3 hashtags on the last line
No sales lines, no "DM us", no invented promises. Return ONLY the caption text.

WHAT THE VIDEO SAYS:
${spoken.slice(0, 9000)}`;
}

async function writeCaption(args) {
  const prompt = captionPrompt(args) + (await glossaryBlock(args.lang === "en" ? "en" : "fa"));
  let text = "";
  if (openaiEnabled()) {
    try {
      text = await openaiRewrite(prompt);
    } catch (e) {
      if (!process.env.ANTHROPIC_API_KEY) throw e;
    }
  }
  if (!text) text = await callClaude([{ role: "user", content: prompt }], false, 1200);
  return cleanText(String(text || "").replace(/^```\w*\n?|```$/g, "")).trim().slice(0, 2200);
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
  const lang = project.language === "en" || (file.stage === "dub" && project.settings && project.settings.dub && project.settings.dub.to === "en") ? "en" : "fa";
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
      const spoken = await spokenText(project, runs, run_id);
      caption = spoken ? await writeCaption({ title: project.title, topic: project.topic || "", stage: stageName, lang, spoken }) : "";
      if (!spoken) console.log("[calendar] no subtitles found for", project.id, run_id);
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


// The Instagram caption of an approved version (Hamed, Dec 23 2026, after the ATIP reel: «also i need to have a
// caption, prepared for the reel to be posted on instagram … add this caption section into the platform (after
// approving versions)»). The first caption retold the whole video; his corrections set the rules below: «کپشن
// اینقدر نباید طولانی باشه … در حد یکی دو تا پاراگراف کوتاه و بعدم 3 تا هشتگ. از کلمه مهاجرت هم استفاده نکن»,
// then «کامل رسمی باشه»: formal written Persian, in the brand's voice.
//
// It is written from what the video SAYS (its subtitles), never from the title alone, kept per version as
// captions/<run id>.json on editing-data, edited by hand on the project page, and used as is by «Add to content
// calendar». Writing takes seconds, so it runs after the answer and the page polls.

import { get, put, getWorkText } from "./store";
import { loadProject, runsOf, approvedFiles, subtitleLines, stageOf, STAGES } from "./projects";
import { glossaryBlock } from "../glossary";
import { openaiEnabled, openaiRewrite } from "../openai";
import { callClaude } from "../anthropic";
import { cleanText } from "../clean-text";
import { ctaWordOf } from "../sugimoto-voice";

const path = (runId) => `captions/${runId}.json`;
// a caption still marked as being written after this long was cut off by a restart
const STALE_MS = 5 * 60 * 1000;
const busy = new Set();
// Hamed, Dec 23 2026: never the word «مهاجرت» (nor مهاجرتی, #مهاجرت_کانادا …) in a caption
const BANNED = /مهاجرت/;

// What the video says, as one text: the run's own subtitle lines first, then the project's
// subtitles version, then any version that has them (a cut version usually does).
export async function spokenText(project, runs, runId) {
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

// The language the version speaks: an English project, or a dub into English.
export function langOf(project, stage) {
  return project.language === "en" || (stage === "dub" && project.settings && project.settings.dub && project.settings.dub.to === "en") ? "en" : "fa";
}

function captionPrompt({ title, topic, stage, lang, spoken }) {
  const fa = lang !== "en";
  // «کلمهٔ «لیست» رو …» in quotes, or said plainly as in «اگه کلمه BC رو داخل کامنت‌ها بنویسید»
  const word = ctaWordOf(spoken) || ((spoken.match(/کلمه(?:ٔ|‌ی|ی)?\s+([A-Za-z0-9\u0600-\u06FF]{1,20})\s+(?:رو|را)\s+(?:داخل|توی|تو|در|زیر|این پایین)?\s*(?:کامنت|بخش کامنت)/) || [])[1] || "");
  const ask = word
    ? fa
      ? `the comment word the video asks for, exactly «${word}», in one formal sentence: «کلمهٔ «${word}» را کامنت کنید …» with what they get, as the video says it`
      : `one sentence asking them to comment «${word}» for what the video promises`
    : fa
      ? "one formal sentence inviting them to book a consultation from the link in the bio (vary the wording; never ask them to comment a word)"
      : "one sentence inviting them to book a consultation from the link in the bio";
  return `You write the Instagram caption of a Reel for Sugimoto Visa (@sugimotovisa), a firm that helps Iranians with visas and permits for Canada and Europe. The Reel is finished; below is what is SAID in it, taken from its subtitles.

VIDEO: ${title}${topic ? `\nTOPIC: ${topic}` : ""}
VERSION: ${stage}

⛔️ GROUNDING (non-negotiable): every fact in the caption (numbers, dates, programs, rules, who it applies to) must be said in the video's words below. Never add one that is not there, and never correct the video: if something is unclear, leave it out.

The video already tells everything; the caption only SUMMARISES it. Never retell the video step by step and never list every case it covers.

Write the caption ${fa ? `in FORMAL written Persian (فارسی نوشتاری و رسمی: «می‌خواهید»، «است»، «کنید», never spoken forms like «می‌خواید»، «هست»، «کنید دیگه»), in the voice of Sugimoto Visa. If the speaker is named, he is «آقای حامد سوگیموتو», in the third person with the polite plural («توضیح می‌دهند»); never write as if he were writing («گفتم»)` : "in formal, plain English, in the voice of Sugimoto Visa; the speaker, if named, is Hamed Sugimoto in the third person"}:
- one or two SHORT paragraphs, about 500 characters in all before the hashtags: the first opens with the video's main point as a question or a plain statement (its key figure if the video gives one), the second says in one or two sentences what the video explains
- then ${ask}
- then exactly 3 hashtags on the last line, specific to the subject
- no emoji bullets, no lists, no exclamation marks, no sales lines, no "DM us", no invented promises${fa ? "\n- NEVER use the word «مهاجرت» or any word or hashtag containing it (no «مهاجرتی», no «اداره مهاجرت»: write IRCC; no #مهاجرت_کانادا)" : ""}
Return ONLY the caption text.

WHAT THE VIDEO SAYS:
${spoken.slice(0, 9000)}`;
}

async function ask(prompt) {
  let text = "";
  if (openaiEnabled()) {
    try {
      text = await openaiRewrite(prompt);
    } catch (e) {
      if (!process.env.ANTHROPIC_API_KEY) throw e;
    }
  }
  if (!text) text = await callClaude([{ role: "user", content: prompt }], false, 1200);
  return cleanText(String(text || "").replace(/^```\w*\n?|```$/g, "")).trim();
}

// At most 3 hashtags, all on the last line, none with the banned word: a model that wrote more, or put
// them inside the text, is corrected by rule.
function tidy(text, fa) {
  const tags = [];
  const body = text
    .split("\n")
    .map((line) => {
      const found = line.match(/#[^\s#]+/g) || [];
      for (const t of found) if (!tags.includes(t) && !(fa && BANNED.test(t))) tags.push(t);
      return line.replace(/#[^\s#]+/g, "").replace(/\s{2,}/g, " ").trim();
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return (body + (tags.length ? "\n\n" + tags.slice(0, 3).join(" ") : "")).slice(0, 2200);
}

export async function writeCaption(args) {
  const fa = args.lang !== "en";
  const prompt = captionPrompt(args) + (await glossaryBlock(fa ? "fa" : "en"));
  let text = tidy(await ask(prompt), fa);
  if (fa && BANNED.test(text)) {
    text = tidy(await ask(`${prompt}\n\nYOUR LAST ANSWER USED THE WORD «مهاجرت»; IT IS NOT ALLOWED. Write it again without it:\n${text}`), fa);
    // a name of the department is the one use with a fixed replacement
    text = text.replace(/اداره(?:ٔ|‌ی)?\s*مهاجرت(?:\s*کانادا)?/g, "IRCC");
  }
  return text;
}

async function approvedFile(user, projectId, runId) {
  const project = await loadProject(user, String(projectId || ""));
  const runs = await runsOf(project.id);
  const file = approvedFiles(runs).find((f) => f.run_id === runId);
  if (!file) {
    const e = new Error("this version is not approved, or its file is not in Drive yet");
    e.status = 400;
    throw e;
  }
  return { project, runs, file };
}

async function startWriting(project, runs, file, by) {
  const key = file.run_id;
  if (busy.has(key)) return;
  busy.add(key);
  const p = path(key);
  const cur = await get(p).catch(() => null);
  await put(p, { ...((cur && cur.data) || {}), run_id: key, project_id: project.id, writing_at: new Date().toISOString(), error: null }, cur ? cur.sha : null, `app: caption for ${key}`).catch(() => {});
  (async () => {
    let text = "";
    let error = null;
    try {
      const spoken = await spokenText(project, runs, key);
      if (!spoken) error = "no subtitles were found for this video";
      else {
        const lang = langOf(project, file.stage);
        const stage = STAGES[file.stage] ? STAGES[file.stage][1] : file.stage;
        text = await writeCaption({ title: project.title, topic: project.topic || "", stage, lang, spoken });
        if (!text) error = "the model gave no caption";
      }
    } catch (e) {
      error = String(e.message || e).slice(0, 200);
      console.log("[caption] not written:", key, error);
    }
    const now = await get(p).catch(() => null);
    const keep = (now && now.data) || {};
    await put(
      p,
      { ...keep, run_id: key, project_id: project.id, writing_at: null, error, ...(text ? { text, written_at: new Date().toISOString(), by: by || null, edited_by: null, edited_at: null } : {}) },
      now ? now.sha : null,
      `app: caption for ${key}`,
    ).catch((e) => console.log("[caption] not saved:", key, String(e.message || e).slice(0, 160)));
    busy.delete(key);
  })();
}

function view(d) {
  const writing = !!(d && d.writing_at && Date.now() - Date.parse(d.writing_at) < STALE_MS);
  return { text: (d && d.text) || "", writing, error: (!writing && d && d.error) || null, written_at: (d && d.written_at) || null, edited_by: (d && d.edited_by) || null, edited_at: (d && d.edited_at) || null };
}

// The caption of an approved version; the first time it is asked for, it starts being written.
export async function captionOf(user, projectId, runId) {
  const { project, runs, file } = await approvedFile(user, projectId, runId);
  const cur = await get(path(runId)).catch(() => null);
  const d = cur && cur.data;
  const v = view(d);
  if (!v.text && !v.writing && !(d && d.error)) {
    await startWriting(project, runs, file, user.id);
    return { ...v, writing: true };
  }
  return v;
}

export async function rewriteCaption(user, projectId, runId) {
  const { project, runs, file } = await approvedFile(user, projectId, runId);
  await startWriting(project, runs, file, user.id);
  return { ...view((await get(path(runId)).catch(() => null))?.data), writing: true };
}

// Typed by hand: kept exactly as typed.
export async function saveCaption(user, projectId, runId, text) {
  const { project } = await approvedFile(user, projectId, runId);
  const clean = String(text || "").replace(/\r/g, "").trim().slice(0, 2200);
  const cur = await get(path(runId)).catch(() => null);
  const next = { ...((cur && cur.data) || {}), run_id: runId, project_id: project.id, text: clean, edited_by: user.id, edited_at: new Date().toISOString(), writing_at: null, error: null };
  await put(path(runId), next, cur ? cur.sha : null, `app: caption for ${runId} edited`);
  return view(next);
}

// For the calendar card: the version's caption when it has one, else one written now (and kept).
export async function captionForCard(project, runs, file) {
  const cur = await get(path(file.run_id)).catch(() => null);
  if (cur && cur.data && cur.data.text) return cur.data.text;
  const spoken = await spokenText(project, runs, file.run_id);
  if (!spoken) return "";
  const stage = STAGES[file.stage] ? STAGES[file.stage][1] : file.stage;
  const text = await writeCaption({ title: project.title, topic: project.topic || "", stage, lang: langOf(project, file.stage), spoken });
  if (text) {
    const now = await get(path(file.run_id)).catch(() => null);
    await put(path(file.run_id), { ...((now && now.data) || {}), run_id: file.run_id, project_id: project.id, text, written_at: new Date().toISOString(), writing_at: null, error: null }, now ? now.sha : null, `app: caption for ${file.run_id}`).catch(() => {});
  }
  return text;
}

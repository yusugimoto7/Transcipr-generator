// Background jobs. The slow steps (writing scripts, sending them to Telegram,
// writing the article, publishing the draft, sending the Word file) run HERE,
// on the server, not inside the browser page.
//
// Why: a phone suspends a page the moment you switch apps, and every step used
// to be a fetch the page was waiting on, so leaving the browser froze the whole
// pipeline halfway. Now the page only starts a job (one tiny request) and later
// asks how it is going; the work continues on Render whether or not anyone is
// looking, and finished material is saved to the shared workspace
// (lib/workspace.js) by the server itself, so it is there even if the page
// never comes back — for everyone on the team.
//
// State is in memory: Render runs one long-lived process, so a job outlives the
// request that started it. A restart mid-job loses it; the page notices (the id
// is unknown) and offers a retry. Finished work is already in the workspace.

import { assistantTurn } from "./assistant.js";
import { POST as scriptPost } from "../app/api/script/route";
import { POST as articlePost } from "../app/api/article/route";
import { POST as publishPost } from "../app/api/publish/route";
import { saveMaterial, setStatus, getEntry, keyOf } from "./workspace";
import { buildCustomTopic, parseLinks } from "./custom-news";
import { cleanVisaImages, scanVisaImages, scanVisaImage, readVisaNotes } from "./visa-news/scan.js";
import { putPending, getPending, dropPending } from "./visa-news/pending.js";
import { splitCases } from "./visa-news/draft.js";
import { drawVisaStories, keptImageUrl, LAYOUT, cleanManual } from "./visa-news/compose.js";
import { saveCase } from "./visa-news/cases.js";
import { voiceOf, kindOf } from "./sugimoto-voice";
import { sourceTextFor, writeSlides, drawSlides, redrawSlide, editSlide, readSlideParts, sendCarousel, templateOf, cleanSlides, capHashtags } from "./carousel";
import { writePost, drawPicture, editPostPicture, sendPost, cleanLink } from "./telegram-post";
import { editStoryPage, designStoryPage, setPageShot } from "./story-page";
import { briefFor } from "./brief";
import { learnFromNote, lessonsBlock } from "./learning";
import { glossaryBlock } from "./glossary";
import { openaiScript } from "./openai";
import { researchIdea, findIdeas } from "./idea-research";
import { remakePost } from "./remakes";
import { ensureSupplement } from "./supplement";
import { officialDrawSource } from "./provinces";
import { videoWorkflowEnabled, videoRequestFrom, requestVideo, twinInEditing } from "./video";
import { listBenchmarks } from "./benchmarks";
import { driveIdOf } from "./video-looks";
import { langOf, materialOf } from "./lang";
import { storyEnabled, writeStory, applyCaseRef, captureShots, drawStory, sendStory, cleanPageManual, cleanTemplate, templateMeta, cleanBg, cleanShots, MAX_PAGES } from "./story";
import { fillStoryPhotos, makeStoryPhoto } from "./story/photo";
import { notifyLater } from "./push";

const store = globalThis.__sugimotoJobs || (globalThis.__sugimotoJobs = new Map());

const KEEP_MS = 3 * 60 * 60 * 1000; // finished jobs stay readable this long
const MAX_RUNNING = 8; // runaway guard: every job spends model calls

const NET_NAMES = { tiktok: ["تیک‌تاک", "TikTok"], instagram: ["اینستاگرام", "Instagram"], facebook: ["فیسبوک", "Facebook"], x: ["ایکس", "X"], youtube: ["یوتیوب", "YouTube"], threads: ["تردز", "Threads"] };
function hostName(u) {
  try {
    return new URL(u).hostname.replace(/^(www|m|vt|vm)\./, "");
  } catch (_) {
    return "";
  }
}
// The card of a shared post that could not be read: named by its network, account and post number so
// two of them never share a title (a topic's key is its title), and marked `unread` with the reason.
function unreadShareTopic(link, why, note) {
  const h = hostName(link);
  const net = Object.keys(NET_NAMES).find((n) => h === n + ".com" || h.endsWith("." + n + ".com") || (n === "x" && h === "twitter.com")) || "";
  const [fa, en] = NET_NAMES[net] || ["شبکهٔ اجتماعی", "social media"];
  const account = (link.match(/\/@([A-Za-z0-9._-]{1,40})/) || [])[1] || "";
  const id = (link.match(/(\d{6,})(?!.*\d{6,})/) || link.match(/\/([A-Za-z0-9_-]{5,})\/?(?:\?|$)/) || [])[1] || Date.now().toString(36);
  const today = new Date().toISOString().slice(0, 10);
  return {
    title_fa: `پست ${fa}${account ? " @" + account : ""} · خونده نشد (${id.slice(-8)})`,
    title_en: `Shared ${en} post${account ? " by @" + account : ""}, not read yet (${id.slice(-8)})`,
    field: "Policy",
    page: "CA",
    why_now: "متن و حرف‌های این پست خونده نشد. ویدیوی ذخیره‌شده‌ش رو روی همین کارت بذار تا از روی حرف‌هاش نوشته بشه.",
    date: today,
    source_url: link,
    post_url: link,
    source_name: h || "shared post",
    grounding: "none",
    score: 60,
    custom: true,
    manual: true,
    unread: String(why || "nothing could be read").slice(0, 600),
    ...(note ? { note: String(note).trim().slice(0, 1500) } : {}),
  };
}

export function topicKeyOf(t) {
  return String((t && (t.title_fa || t.title_en)) || "").trim().toLowerCase();
}

// Run an existing route handler in-process, so the job and the HTTP endpoint
// can never disagree about how a step works.
async function callRoute(handler, body) {
  const req = new Request("http://internal.invalid/job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await handler(req);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || "HTTP " + res.status);
  return data;
}

// The story layout the page or a note may set (lib/visa-news/compose.js LAYOUT).
function cleanLayout(l) {
  const x = l && typeof l === "object" ? l : {};
  return {
    big: ["letter", "timeline", "none"].includes(x.big) ? x.big : LAYOUT.big,
    first: ["letter", "timeline"].includes(x.first) ? x.first : LAYOUT.first,
    text: ["over", "below"].includes(x.text) ? x.text : LAYOUT.text,
    size: ["small", "normal", "large"].includes(x.size) ? x.size : LAYOUT.size,
    // Hand-drawn layouts, one per story (by its number on the page).
    ...(x.manual && typeof x.manual === "object" && !Array.isArray(x.manual) ? { manual: Object.fromEntries(Object.entries(x.manual).slice(0, 10).map(([k, v]) => [String(k).slice(0, 4), cleanManual(v)]).filter(([, v]) => v)) } : {}),
  };
}

// Every voice's version of a topic's scripts is kept side by side (Hamed, Nov 4 2026: changing the
// voice must not throw away what was written before). The top-level script fields stay the active
// version, so everything that reads a script keeps working; `versions[voice]` holds each one.
function versionsWith(saved, voice, cur) {
  const v = { ...((saved && saved.versions) || {}) };
  const had = saved && (saved.script_fa || saved.script_en) ? { script_fa: saved.script_fa || "", script_en: saved.script_en || "", hooks_fa: saved.hooks_fa || [], hooks_en: saved.hooks_en || [], cta_fa: saved.cta_fa || null } : null;
  if (had && !v[saved.voice || "hamed"]) v[saved.voice || "hamed"] = had;
  v[voice] = { script_fa: cur.script_fa || "", script_en: cur.script_en || "", hooks_fa: cur.hooks_fa || [], hooks_en: cur.hooks_en || [], cta_fa: cur.cta_fa || null };
  return v;
}

const runners = {
  // Hamed's note, read for a rule to keep (lib/learning.js). Admin only: checked in /api/jobs.
  async learn(job, { topic, scope, note, context, by }) {
    const r = await learnFromNote({ scope, note, context, topicTitle: (topic && (topic.title_fa || topic.title_en)) || "", by });
    return { topic, ...r };
  },

  // News from the editor's own links (lib/custom-news.js). The card is saved
  // as a new topic in the shared workspace, so it is in everyone's list.
  async custom_news(job, { links, note, images, videos, shared_by }) {
    let built;
    try {
      built = await buildCustomTopic({ links, note, images, videos });
    } catch (e) {
      // A post shared from the phone is a card whatever happens (Hamed, Dec 13 2026: «کارت رو بسازی در هر
      // صورت»): when nothing of it could be read, the card holds the link and why, writes nothing from it,
      // and takes the saved video on its own page (share_fill).
      const msg = String(e.message || e);
      const link = parseLinks(links, 1)[0];
      if (!shared_by || !link || !/^nothing could be read/.test(msg)) throw e;
      const topic = unreadShareTopic(link, msg.replace(/^nothing could be read:\s*/, ""), note);
      Object.assign(topic, { shared: true, shared_by: String(shared_by).slice(0, 60) });
      await setStatus(topic, "new").catch(() => {});
      return { topic, unread: true, skipped: [{ url: link, error: topic.unread }] };
    }
    const { topic, skipped } = built;
    // sent from the phone's Share menu (app/api/share): who sent it, shown on the card
    if (shared_by) Object.assign(topic, { shared: true, shared_by: String(shared_by).slice(0, 60) });
    await setStatus(topic, "new").catch(() => {});
    return { topic, skipped };
  },

  // The saved video of a shared post nothing could be read from, uploaded on its card (read as words
  // by /api/custom-news/video): the card is written from it now, and the unread card leaves the list.
  async share_fill(job, { topic, videos }) {
    if (!topic || !topic.unread) throw new Error("this card was already read; reload the page");
    const link = topic.post_url || topic.source_url || "";
    const { topic: made } = await buildCustomTopic({ links: [], videos, note: topic.note || "" });
    Object.assign(made, {
      post_url: link,
      source_name: made.source_name === "uploaded video" && link ? hostName(link) : made.source_name,
      ...(topic.shared ? { shared: true, shared_by: topic.shared_by || "" } : {}),
    });
    await setStatus(made, "new");
    await setStatus(topic, "archived").catch(() => {});
    return { topic: made };
  },

  // Visa results (lib/visa-news): the pictures are read for what must be hidden and the dates to
  // mark; the page shows every box to be checked. Nothing is stored: the pictures stay with the page.
  // The case lives in the server's memory while this runs (lib/visa-news/pending.js), so leaving or
  // closing the page does not lose it: the page lists it from there and opens it when it is read.
  async visa_scan(job, { images, notes, caseId }) {
    const list = cleanVisaImages(images);
    if (!list.length) throw new Error("add at least one picture");
    const id = /^vc-[a-z0-9]{6,24}$/.test(String(caseId || "")) ? String(caseId) : "";
    const progress = (n) => {
      job.result = { stage: "reading", done: n, total: list.length };
      if (id) putPending(id, { status: "reading", progress: `${n} از ${list.length}` });
    };
    if (id) putPending(id, { status: "reading", progress: "", images: list, notes: String(notes || "").slice(0, 3000) });
    progress(0);
    try {
      const [scans, clients] = await Promise.all([
        scanVisaImages(list, progress),
        readVisaNotes(notes).catch((e) => {
          console.log("[visa-news] notes not read:", String(e?.message || e).slice(0, 160));
          return [];
        }),
      ]);
      const ids = [];
      if (id) {
        const parts = splitCases(scans, clients);
        parts.forEach((c, k) => {
          const cid = k === 0 ? id : "vc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          ids.push(cid);
          putPending(cid, { status: "ready", progress: "", images: c.idx.map((i) => list[i]), scans: c.scans, groups: c.groups, texts: c.texts, kinds: c.kinds, opts: { mark: "marker", background: "light", watermark: true }, checked: false });
        });
      }
      return { stage: "done", scans, clients, cases: ids };
    } catch (e) {
      if (id) putPending(id, { status: "error", error: String(e?.message || e).slice(0, 200) });
      throw e;
    }
  },

  // One picture read again with the team's note for it ("also mark the decision date"); its boxes
  // are replaced, the rest of the case stays.
  async visa_fix(job, { caseId, index, note, learnFrom }) {
    const c = getPending(String(caseId || ""));
    if (!c || !c.images) throw new Error("this case is no longer on the server; upload its pictures again");
    const i = Number(index);
    if (!c.images[i]) throw new Error("no such picture");
    const scan = await scanVisaImage(c.images[i], { note: String(note || "").slice(0, 800) });
    const scans = (c.scans || []).slice();
    scans[i] = scan;
    putPending(c.id, { scans });
    return { scan, index: i };
  },

  // The team's note on the finished stories ("shorter text", "dark background", "name first"): the
  // text and the look change as asked, never the facts; the page then draws again.
  async visa_restyle(job, { texts, note, opts }) {
    const n = String(note || "").trim().slice(0, 1000);
    if (!n) throw new Error("write the note first");
    const now = Object.fromEntries(Object.entries(texts && typeof texts === "object" ? texts : {}).slice(0, 10).map(([k, v]) => [k, String(v).slice(0, 1200)]));
    const taught = (await lessonsBlock("visa", "fa")) + (await glossaryBlock("fa"));
    const raw = await openaiScript(`You edit the Persian lines of Instagram "visa approved" stories for Sugimoto Visa, a Persian immigration brand. Each story shows a client's covered approval letter or timeline, and these lines under it.

CURRENT LINES, per story (JSON): ${JSON.stringify(now)}
CURRENT LOOK: background "${String((opts && opts.background) || "light")}" (light | dark | brand), layout ${JSON.stringify(cleanLayout(opts && opts.layout))}.
LAYOUT OPTIONS: "big": which picture takes most of the height ("letter" = the approval letter, "timeline", or "none" for equal); "first": which picture is on top ("letter" | "timeline"); "text": "over" = the lines laid over the big picture where they hide nothing important (dates, decision sentence, permit type), or "below" = under the pictures; "size": text size "small" | "normal" | "large".

THE TEAM'S NOTE:
"""
${n}
"""
${taught}
The logo is on every story and cannot be taken off; a note that asks for that goes into not_done. Change the lines, the look and the layout as the note asks (e.g. "the letter bigger" → big "letter"; "the writing on the letter" → text "over"; "smaller writing" → size "small"). Never add a fact (date, age, visa type, name) that is not in the current lines or the note; keep the «⬅️ label: value» line format unless the note asks otherwise; a line with no value is left out.

Answer with JSON only: {"texts": {same keys: new lines}, "background": "light|dark|brand", "layout": {"big": "", "first": "", "text": "", "size": ""}, "not_done": "in Persian, what the note asked that none of these can change, or empty"}`, { maxOutputTokens: 2000 });
    const m = String(raw || "").replace(/```json/gi, "").replace(/```/g, "").match(/\{[\s\S]*\}/);
    let out = null;
    try {
      out = m ? JSON.parse(m[0]) : null;
    } catch {}
    if (!out || !out.texts) throw new Error("the answer could not be read; try again");
    const keep = Object.fromEntries(Object.keys(now).map((k) => [k, String(out.texts[k] ?? now[k]).slice(0, 1200)]));
    return {
      texts: keep,
      opts: { ...(opts || {}), background: ["light", "dark", "brand"].includes(out.background) ? out.background : (opts && opts.background) || "light", watermark: true, layout: cleanLayout({ ...cleanLayout(opts && opts.layout), ...(out.layout || {}) }) },
      not_done: String(out.not_done || "").slice(0, 300),
    };
  },

  // The checked pictures, covered for good, made into stories (one or two pictures each). A
  // picture is a fresh upload with its checked boxes (sent again, or `{ pending: true }` when the
  // server still holds the case), or a covered picture of a saved case.
  async visa_story(job, { images, stories, mark, background, watermark, layout, case: kase }) {
    const kinds = (kase && Array.isArray(kase.kinds) ? kase.kinds : []).map(String);
    const lay = cleanLayout(layout);
    const held = kase && kase.id ? getPending(String(kase.id)) : null;
    const given = (Array.isArray(images) ? images : []).slice(0, 10);
    const fresh = cleanVisaImages(given.map((im, i) => (im && im.data ? im : im && im.pending && held && held.images && held.images[i] ? held.images[i] : { data: "" })));
    let f = 0;
    const list = given.map((im, i) => {
      if (im && im.url && keptImageUrl(im.url)) return { url: im.url, marks: Array.isArray(im.marks) ? im.marks.slice(0, 80) : [], kind: kinds[i] || "" };
      if (im && (im.data || (im.pending && held && held.images && held.images[i]))) {
        const ok = fresh[f++];
        return ok ? { ...ok, boxes: Array.isArray(im.boxes) ? im.boxes.slice(0, 200) : [], kind: kinds[i] || "" } : null;
      }
      return null;
    });
    const want = (Array.isArray(stories) ? stories : []).slice(0, 10).map((st) => ({ images: (st.images || []).map(Number).filter((i) => list[i]).slice(0, 2), text: String(st.text || "").slice(0, 1200), manual: cleanManual(st.manual) }));
    if (!want.some((st) => st.images.length)) throw new Error("put at least one picture in a story");
    job.result = { stage: "drawing", done: 0, total: want.length };
    const drawn = await drawVisaStories({ images: list, stories: want.filter((st) => st.images.length), mark, background, layout: lay }, (n) => (job.result = { stage: "drawing", done: n, total: want.length }));
    // The case is saved for the team once its stories exist, with covered pictures only, and the
    // originals held in memory are let go.
    let saved = null;
    if (kase && kase.id && drawn.stories.some((x) => x.url)) {
      saved = await saveCase({
        id: String(kase.id),
        title: String(kase.title || "").slice(0, 200),
        created: Number(kase.created) || Date.now(),
        covered: drawn.covered,
        marks: drawn.marks,
        kinds: Array.isArray(kase.kinds) ? kase.kinds.slice(0, 10).map(String) : [],
        groups: Array.isArray(kase.groups) ? kase.groups.slice(0, 10).map(Number) : [],
        texts: kase.texts && typeof kase.texts === "object" ? Object.fromEntries(Object.entries(kase.texts).slice(0, 10).map(([k, v]) => [k, String(v).slice(0, 1200)])) : {},
        opts: { mark, background, watermark: true, layout: lay },
        stories: drawn.stories,
      }).catch((e) => {
        console.log("[visa-news] case not saved:", String(e?.message || e).slice(0, 160));
        return null;
      });
      if (saved) dropPending(String(kase.id));
    }
    return { stage: "done", stories: drawn.stories, covered: drawn.covered, marks: drawn.marks, saved: !!saved };
  },

  // One of the page's own best posts made again for today (lib/remakes.js); listed with research.
  async remake(job, { post }) {
    const r = await remakePost(post);
    for (const t of r.topics) await setStatus(t, "new").catch(() => {});
    return r;
  },

  // An idea researched into a card, or a subject searched for several post ideas
  // (lib/idea-research.js). Every card is new in the shared workspace, like custom news.
  async research(job, { mode, query, count }) {
    const r = mode === "ideas" ? await findIdeas(query, count) : await researchIdea(query);
    for (const t of r.topics) await setStatus(t, "new").catch(() => {});
    return r;
  },

  // Scripts only. The Telegram news post is its own step now, chosen per
  // topic on the topic page (it used to go out automatically here).
  async script(job, { topic, picked, voice: askedVoice, again = false, tone = "" }) {
    if (topic && topic.unread) throw new Error("this post could not be read: upload its saved video on the card first");
    const voice = voiceOf(askedVoice);
    // A voice already written is only switched to, at once, nothing rewritten; `again` writes it anew.
    if (askedVoice && !again) {
      const entry = await getEntry(keyOf(topic)).catch(() => null);
      const saved = (entry && entry.materials.script) || {};
      const have = (saved.versions || {})[voice] || ((saved.voice || "hamed") === voice && (saved.script_fa || saved.script_en) ? saved : null);
      if (have && (have.script_fa || have.script_en)) {
        const cur = { script_fa: have.script_fa || "", script_en: have.script_en || "", hooks_fa: have.hooks_fa || [], hooks_en: have.hooks_en || [], cta_fa: have.cta_fa || null };
        const versions = versionsWith(saved, voice, cur);
        await saveMaterial("script", topic, { ...cur, sources: saved.sources || [], supplement: saved.supplement || null, brief: saved.brief || null, voice, versions }).catch(() => {});
        return { fa: cur.script_fa, en: cur.script_en, hooks_fa: cur.hooks_fa, hooks_en: cur.hooks_en, sources: saved.sources || [], supplement: saved.supplement || null, brief: saved.brief || null, cta_fa: cur.cta_fa, voice, versions, enError: "" };
      }
    }
    const prevEntry = await getEntry(keyOf(topic)).catch(() => null);
    const prevSaved = (prevEntry && prevEntry.materials.script) || {};
    // Used from now on, for everyone: the list shows it as being written (on top, when just picked).
    await setStatus(topic, "active", { pick: !!picked }).catch(() => {});
    // The topic's own page first: when it does not answer what the card promises, trusted pages
    // are found and read before anything is written (lib/supplement.js); the page says so meanwhile.
    const sup = await ensureSupplement(topic, (stage) => (job.result = { stage })).catch(() => null);
    job.result = { stage: "writing" };
    const sources = (sup && sup.sources) || [];
    const supplement = sup && sup.searched ? { enough: !!sup.enough, missing: sup.missing || "" } : null;
    // Settled separately: an English failure must not throw away the Farsi.
    const [faR, enR] = await Promise.allSettled([
      callRoute(scriptPost, { topic, lang: "fa", voice, tone }),
      callRoute(scriptPost, { topic, lang: "en", voice, tone }),
    ]);
    const fa = faR.status === "fulfilled" ? faR.value.text || "" : "";
    const en = enR.status === "fulfilled" ? enR.value.text || "" : "";
    if (!fa && !en) throw new Error((faR.reason && faR.reason.message) || "empty script");
    // Hook options are kept apart from the script, so they are never read out in the video.
    const hooks_fa = (faR.status === "fulfilled" && faR.value.hooks) || [];
    const hooks_en = (enR.status === "fulfilled" && enR.value.hooks) || [];
    // The comment word the Persian script ends with, and the site page the team's DM sends for it.
    const cta_fa = (faR.status === "fulfilled" && faR.value.cta) || null;
    const versions = versionsWith(prevSaved, voice, { script_fa: fa, script_en: en, hooks_fa, hooks_en, cta_fa });
    // what the scripts were built around (lib/brief.js), shown over them
    const brief = (faR.status === "fulfilled" && faR.value.brief) || (enR.status === "fulfilled" && enR.value.brief) || null;
    await saveMaterial("script", topic, { script_fa: fa, script_en: en, hooks_fa, hooks_en, sources, supplement, brief, cta_fa, voice, versions }).catch(() => {});
    return { fa, en, hooks_fa, hooks_en, sources, supplement, brief, cta_fa, voice, versions, enError: enR.status === "rejected" ? String(enR.reason?.message || enR.reason) : "" };
  },

  // Rewrite the English script: into English when it came back in Farsi,
  // and/or to the length chosen for the video. Saved as the topic's English
  // script, the Farsi one kept.
  async script_en(job, { topic, script, seconds, notes, save = true }) {
    const entry = await getEntry(keyOf(topic)).catch(() => null);
    const saved = (entry && entry.materials.script) || {};
    const base = String(script || saved.script_en || saved.script_fa || "").trim();
    if (!base) throw new Error("write the scripts first");
    const { text } = await callRoute(scriptPost, { topic, lang: "en", rewrite: { script: base, seconds, notes } });
    if (save) {
      const cur = { script_fa: saved.script_fa || "", script_en: text, hooks_fa: saved.hooks_fa || [], hooks_en: saved.hooks_en || [], cta_fa: saved.cta_fa || null };
      await saveMaterial("script", topic, { ...cur, sources: saved.sources || [], supplement: saved.supplement || null, brief: saved.brief || null, voice: saved.voice || "hamed", versions: versionsWith(saved, saved.voice || "hamed", cur) }).catch(() => {});
    }
    return { en: text, seconds: Number(seconds) || 0 };
  },
  // The team's note under a script: that language's script rewritten by it, from the same source;
  // the other language's script is kept as it is. Opening-line options are made again for it.
  async script_fix(job, { topic, lang, script, note, set }) {
    const l = lang === "en" ? "en" : "fa";
    // the assistant's own new text (lib/assistant.js), saved as it is: no second rewrite
    if (typeof set === "string" && set.trim()) {
      const entry = await getEntry(keyOf(topic)).catch(() => null);
      const saved = (entry && entry.materials.script) || {};
      const fixed = { script_fa: saved.script_fa || "", script_en: saved.script_en || "", hooks_fa: saved.hooks_fa || [], hooks_en: saved.hooks_en || [], cta_fa: saved.cta_fa || null, ["script_" + l]: set.trim().slice(0, 12000) };
      await saveMaterial("script", topic, { ...fixed, sources: saved.sources || [], supplement: saved.supplement || null, brief: saved.brief || null, voice: saved.voice || "hamed", versions: versionsWith(saved, saved.voice || "hamed", fixed) }).catch(() => {});
      return { lang: l, text: fixed["script_" + l], hooks: fixed["hooks_" + l], cta: l === "fa" ? fixed.cta_fa : null, note: String(note || "") };
    }
    const n = String(note || "").trim().slice(0, 1500);
    if (!n) throw new Error("write the note first");
    const entry = await getEntry(keyOf(topic)).catch(() => null);
    const saved = (entry && entry.materials.script) || {};
    const base = String(script || saved["script_" + l] || "").trim();
    if (!base) throw new Error("write the scripts first");
    // A script written before the check reads the trusted extra pages too, when its page is thin.
    const sup = await ensureSupplement(topic).catch(() => null);
    const { text, hooks, cta } = await callRoute(scriptPost, { topic, lang: l, revise: { script: base, note: n }, voice: saved.voice });
    if (!text) throw new Error("the script came back empty; try again");
    const fixed = {
      script_fa: saved.script_fa || "",
      script_en: saved.script_en || "",
      hooks_fa: saved.hooks_fa || [],
      hooks_en: saved.hooks_en || [],
      cta_fa: l === "fa" ? cta || null : saved.cta_fa || null,
      ["script_" + l]: text,
      ["hooks_" + l]: hooks || [],
    };
    await saveMaterial("script", topic, {
      ...fixed,
      sources: (sup && sup.sources) || saved.sources || [],
      supplement: sup && sup.searched ? { enough: !!sup.enough, missing: sup.missing || "" } : saved.supplement || null,
      voice: saved.voice || "hamed",
      versions: versionsWith(saved, saved.voice || "hamed", fixed),
    }).catch(() => {});
    return { lang: l, text, hooks: hooks || [], cta: l === "fa" ? cta || null : null, note: n };
  },
  async article(job, { topic, lang, mode, article: given }) {
    // the assistant's changes to the saved article (lib/assistant.js): merged over it, nothing rewritten
    if (mode === "save") {
      const entry = await getEntry(keyOf(topic)).catch(() => null);
      const cur = (entry && entry.materials[materialOf("article", lang)] && entry.materials[materialOf("article", lang)].article) || null;
      if (!cur) throw new Error("write the article first");
      const pick = {};
      for (const f of ["title_fa", "meta_description", "excerpt", "content_html"]) if (given && typeof given[f] === "string" && given[f].trim()) pick[f] = given[f];
      const article = { ...cur, ...pick };
      await saveMaterial(materialOf("article", lang), topic, { article });
      return { article };
    }
    await ensureSupplement(topic).catch(() => null);
    await setStatus(topic, "active").catch(() => {});
    const data = await callRoute(articlePost, { topic, lang: langOf(lang) });
    await saveMaterial(materialOf("article", lang), topic, { article: data.article }).catch(() => {});
    return { article: data.article, provider: data.provider };
  },


  // One turn of the topic page's assistant (lib/assistant.js): an answer and the parts it changed;
  // the page saves each change through that part's own step.
  async assistant(job, { topic, messages, lang }) {
    return assistantTurn({ topic, messages, lang: langOf(lang) });
  },

  // The news post edited in the app: written (or rewritten with a note),
  // saved as edited, given a picture, and sent to the public channel only
  // when someone presses Send.
  async telegram_write(job, { topic, notes, revise, lang }) {
    await ensureSupplement(topic).catch(() => null);
    await setStatus(topic, "active").catch(() => {});
    const saved = await savedPost(topic, lang);
    const note = String(notes || "").trim().slice(0, 1500);
    // the post retells the topic's final script, in its language (Hamed, Nov 12 2026: every piece goes
    // on from the final script); with no script yet it is written from the news as before
    const entryNow = await getEntry(keyOf(topic)).catch(() => null);
    const sc = (entryNow && entryNow.materials.script) || {};
    const script = String((langOf(lang) === "en" ? sc.script_en : sc.script_fa) || "").trim();
    const { text, link } = await writePost(topic, { notes: note, previous: revise ? saved.text || "" : "", lang: langOf(lang), script });
    const post = { ...saved, text, link, notes: note, written_at: Date.now(), lang: langOf(lang) };
    await saveMaterial(materialOf("telegram", lang), topic, post);
    return post;
  },
  async telegram_save(job, { topic, text, link, lang }) {
    const post = { ...(await savedPost(topic, lang)), text: String(text || "").slice(0, 3800), link: cleanLink(link), edited_at: Date.now(), lang: langOf(lang) };
    await saveMaterial(materialOf("telegram", lang), topic, post);
    return post;
  },
  async telegram_image(job, { topic, text, edit, notes, lang }) {
    const saved = await savedPost(topic, lang);
    const body = String(text || saved.text || "");
    if (!body.trim()) throw new Error("write the post first");
    let pic;
    if (edit && String(edit).trim()) {
      if (!saved.image_url) throw new Error("make the picture first");
      pic = await editPostPicture(topic, saved.image_url, edit, body, langOf(lang));
    } else {
      pic = await drawPicture(topic, body, notes, langOf(lang));
    }
    const post = {
      ...saved, text: body, image_url: pic.url, kept: pic.kept,
      image_edits: edit ? [...(saved.image_edits || []), String(edit).trim().slice(0, 300)].slice(-5) : [],
    };
    await saveMaterial(materialOf("telegram", lang), topic, post);
    return post;
  },
  async telegram_send(job, { topic, text, link, lang }) {
    const saved = await savedPost(topic, lang);
    const post = { ...saved, text: String(text ?? saved.text ?? "").slice(0, 3800), link: link === undefined ? saved.link : cleanLink(link) };
    const r = await sendPost(post, langOf(lang));
    const done = { ...post, sent: Date.now(), sent_to: "public" };
    await saveMaterial(materialOf("telegram", lang), topic, done).catch(() => {});
    return { ...done, messages: r.messages.length };
  },

  async publish(job, { article }) {
    return callRoute(publishPost, { article });
  },

  // Carousel: slide texts first (shown as soon as they exist), then one image
  // per slide. Saved after the texts and again when the images are in, so a
  // restart midway keeps what was done and the page offers to finish it.
  // `mode`: "text" writes the slides and stops (a draft the editor changes in the app), "save"
  // keeps the editor's text, "draw" draws from the editor's text; none writes and draws at once.
  async carousel(job, { topic, count, notes, revise, mode = "", num = 0, slides: given, caption: givenCaption, template, lang: asked, carousel_kind: askedKind, voice: askedVoice, own = false }) {
    const lang = langOf(asked);
    const M = materialOf("carousel", lang);
    await setStatus(topic, "active").catch(() => {});
    // only writing the text reads the source; the team's own slides are drawn as they are
    if (!["save", "draw", "restore", "remove", "clear"].includes(mode)) await ensureSupplement(topic).catch(() => null);
    const note = String(notes || "").slice(0, 1500);
    const tpl = templateOf(template).id;
    const kind = own ? "own" : kindOf(askedKind);
    const voice = voiceOf(askedVoice);
    // The version being replaced is kept once, so a redesign can be undone (Hamed, Nov 6 2026:
    // "change the template, the number of posts, the tone after the design"): only a drawn version is
    // worth keeping, and a version that is itself a restored one does not nest.
    const compact = (c) =>
      c && (c.slides || []).some((x) => x.image_url)
        ? { slides: c.slides.map((x) => ({ num: x.num, content: x.content, image_url: x.image_url || "", kept: x.kept })), caption: c.caption || "", count: c.count, notes: c.notes || "", template: c.template, kind: c.kind, voice: c.voice }
        : null;
    if (mode === "restore") {
      const entry = await getEntry(keyOf(topic)).catch(() => null);
      const cur = (entry && entry.materials[M]) || {};
      if (!cur.before) throw new Error("there is no earlier version to go back to");
      const back = { ...cur.before, slides: cur.before.slides.map((x) => ({ ...x })), sent: {}, lang, ...(compact(cur) ? { before: compact(cur) } : {}) };
      await saveMaterial(M, topic, back);
      return { stage: "done", ...back };
    }
    // Deleting (Hamed, Dec 2 2026: "a delete button"): one slide ("remove" + num), the others keeping
    // their pictures and moving up a number, or the whole carousel ("clear"). Nothing is written or
    // drawn; the version before is kept like any other change, so «Earlier version» brings it back.
    if (mode === "remove" || mode === "clear") {
      const entry = await getEntry(keyOf(topic)).catch(() => null);
      const cur = (entry && entry.materials[M]) || {};
      const had = cur.slides || [];
      if (!had.length) throw new Error("there is no carousel to delete");
      const before = compact(cur) || cur.before || null;
      const rest = mode === "clear" ? [] : had.filter((x) => x.num !== Number(num)).map((x, i) => ({ ...x, num: i + 1 }));
      if (mode === "remove" && rest.length === had.length) throw new Error("that slide is not in the carousel");
      if (mode === "remove" && !rest.length) throw new Error("this is the only slide: delete the whole carousel instead");
      const next = { slides: rest, caption: mode === "clear" ? "" : cur.caption || "", count: rest.length, notes: cur.notes || "", template: cur.template, sent: {}, lang, kind: cur.kind, voice: cur.voice, ...(mode === "clear" ? { cleared: true } : cur.draft ? { draft: true } : {}), ...(before ? { before } : {}) };
      await saveMaterial(M, topic, next);
      return { stage: "done", ...next };
    }
    if (mode === "save" || mode === "draw") {
      const slides = cleanSlides(given);
      if (!slides.length) throw new Error("write the slides first");
      const entry = await getEntry(keyOf(topic)).catch(() => null);
      const prev = (entry && entry.materials[M]) || {};
      // A slide whose words and look did not change keeps its picture: editing slide 3 redraws slide 3.
      // Found by its words, not its number: removing or adding a slide shifts the numbers of the ones
      // after it, and those keep their pictures while they keep their place (cover, middle, last).
      const role = (n, total) => (n === 1 ? "cover" : n === total ? "last" : "mid");
      const prevN = (prev.slides || []).length;
      for (const sl of slides) {
        const old = (prev.slides || []).find((x) => x.content === sl.content && role(x.num, prevN) === role(sl.num, slides.length));
        if (old && old.image_url && old.content === sl.content && templateOf(prev.template).id === tpl) Object.assign(sl, { image_url: old.image_url, kept: old.kept });
      }
      const redrawn = mode === "draw" && (templateOf(prev.template).id !== tpl || slides.length !== (prev.slides || []).length || slides.some((sl) => { const o = (prev.slides || []).find((x) => x.num === sl.num); return !o || o.content !== sl.content; }));
      const before = redrawn ? compact(prev) || prev.before : prev.before;
      const carousel = { slides, caption: capHashtags(String(givenCaption ?? prev.caption ?? "").slice(0, 4000)), count: slides.length, notes: note || prev.notes || "", template: tpl, sent: mode === "save" ? prev.sent || {} : {}, ...(mode === "save" && !slides.some((x) => x.image_url) ? { draft: true } : {}), lang, kind: own ? "own" : prev.kind || kind, voice: own ? "own" : prev.voice || voice, ...(before ? { before } : {}) };
      await saveMaterial(M, topic, carousel).catch(() => {});
      if (mode === "save") return { stage: "done", ...carousel };
      job.result = { stage: "drawing", ...carousel };
      await drawSlides(topic, slides, carousel.notes, () => {
        job.result = { stage: "drawing", ...carousel, slides: slides.map((x) => ({ ...x })) };
      }, tpl, lang);
      await saveMaterial(M, topic, carousel).catch(() => {});
      return { stage: "done", ...carousel };
    }
    const sourceText = await sourceTextFor(topic);
    if (!sourceText || sourceText.length < 60) throw new Error("no source text to build the carousel from");
    const entryNow = await getEntry(keyOf(topic)).catch(() => null);
    const current = (entryNow && entryNow.materials[M]) || null;
    const previous = revise ? current : null;
    const before = compact(current) || (current && current.before) || null;
    job.result = { stage: "writing", slides: [], caption: "" };
    // the script written for this topic, in the carousel's language: the slides are built from it
    // (Hamed, Nov 11 2026), the carousel's voice first, else the script on screen; a revision of the
    // carousel itself works from the carousel instead (writeSlides)
    const savedScript = (entryNow && entryNow.materials && entryNow.materials.script) || {};
    const scriptOf = (v) => (v ? String((lang === "en" ? v.script_en : v.script_fa) || "") : "");
    const script = scriptOf((savedScript.versions || {})[voice]) || scriptOf(savedScript);
    const { slides, caption } = await writeSlides(topic, count, note, sourceText, { previous, lang, kind, voice, script, brief: script ? null : await briefFor(topic, sourceText) });
    const carousel = { slides, caption, count: slides.length, notes: note, template: tpl, sent: {}, ...(mode === "text" ? { draft: true } : {}), lang, kind, voice, ...(before ? { before } : {}) };
    if (mode === "text") {
      await saveMaterial(M, topic, carousel).catch(() => {});
      return { stage: "done", ...carousel };
    }
    job.result = { stage: "drawing", ...carousel };
    await saveMaterial(M, topic, carousel).catch(() => {});
    await drawSlides(topic, slides, note, () => {
      job.result = { stage: "drawing", ...carousel, slides: slides.map((x) => ({ ...x })) };
    }, tpl, lang);
    await saveMaterial(M, topic, carousel).catch(() => {});
    return { stage: "done", ...carousel };
  },

  // Redraw one slide (num) or every slide still without an image
  // ("missing"); with `edit`, change only that slide as the editor asks.
  async carousel_slide(job, { topic, num, edit, text, parts, lang: asked }) {
    const lang = langOf(asked);
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("carousel", lang)];
    if (!saved) throw new Error("no carousel saved for this topic");
    const carousel = { slides: saved.slides.map((x) => ({ ...x })), caption: saved.caption, count: saved.count, notes: saved.notes || "", template: templateOf(saved.template).id, sent: saved.sent || {}, lang };
    if (num === "missing") await drawSlides(topic, carousel.slides, carousel.notes, () => {}, carousel.template, lang);
    else if ((edit && String(edit).trim()) || (text && String(text).trim())) await editSlide(topic, carousel.slides, num, edit, lang, text, parts);
    else await redrawSlide(topic, carousel.slides, num, carousel.notes, carousel.template, lang);
    await saveMaterial(materialOf("carousel", lang), topic, carousel);
    return { stage: "done", ...carousel };
  },

  // The text blocks on one slide's picture, for the ✏️ window's boxes; kept with the slide until the
  // picture changes.
  async carousel_read(job, { topic, num, lang: asked }) {
    const lang = langOf(asked);
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("carousel", lang)];
    const s = saved && (saved.slides || []).find((x) => x.num === Number(num));
    if (!s || !s.image_url) throw new Error("this slide has no picture yet");
    if (s.parts && s.parts_of === s.image_url) return { num: s.num, image_url: s.image_url, parts: s.parts };
    const parts = await readSlideParts(s.image_url);
    const slides = saved.slides.map((x) => (x.num === s.num ? { ...x, parts, parts_of: s.image_url } : x));
    const carousel = { slides, caption: saved.caption, count: saved.count, notes: saved.notes || "", template: templateOf(saved.template).id, sent: saved.sent || {}, lang };
    await saveMaterial(materialOf("carousel", lang), topic, carousel).catch(() => {});
    return { num: s.num, image_url: s.image_url, parts };
  },

  async carousel_send(job, { topic, target, lang }) {
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("carousel", lang)];
    if (!saved) throw new Error("no carousel saved for this topic");
    const r = await sendCarousel(saved, target === "public" ? "public" : "review");
    const sent = { ...(saved.sent || {}), [target === "public" ? "public" : "review"]: Date.now() };
    await saveMaterial(materialOf("carousel", lang), topic, {
      slides: saved.slides, caption: saved.caption, count: saved.count, notes: saved.notes || "", sent, lang: langOf(lang),
    }).catch(() => {});
    return { sent, ...r };
  },

  // Fact story: text first, then the screenshots of the original source
  // (taken only now, for this topic), then each page is drawn. Saved after
  // every stage so a restart keeps what was done.
  async story(job, { topic, count, notes, revise, bg, template, shots: askedShots, lang: asked }) {
    const lang = langOf(asked);
    const M = materialOf("story", lang);
    if (!storyEnabled()) throw new Error("stories need a browser on the server: Chromium (in the Docker image) or HCTI_USER_ID + HCTI_API_KEY");
    await setStatus(topic, "active").catch(() => {});
    await ensureSupplement(topic).catch(() => null);
    const note = String(notes || "").slice(0, 1500);
    // A provincial draw is told and photographed from the province's own
    // page, not the news site that reported it.
    const official = await officialDrawSource(topic).catch(() => null);
    const shotTopic = official ? { ...topic, source_url: official.url, source_name: official.name } : topic;
    const sourceText = official ? official.text : await sourceTextFor(topic);
    if (!sourceText || sourceText.length < 60) throw new Error("no source text to build the story from");
    const entry = await getEntry(keyOf(topic)).catch(() => null);
    const saved = (entry && entry.materials[M]) || null;
    job.result = { stage: "writing", pages: [], caption: "" };
    const hint = official ? `The source text is ${official.name}'s own results page. Page 1 quotes the line for this draw exactly as written there: ${official.evidence}` : "";
    // The story is one text in two parts, written the way Hamed writes his own (Nov 25 2026). With a
    // script saved for the topic it tells that script's point with its facts (the script is the master
    // text, Nov 12 2026; it was cut into the story word for word from Nov 11, which gave pages of spoken
    // script, not a story); with none it is built on the topic's brief (lib/brief.js).
    const savedScript = (entry && entry.materials.script) || {};
    const scriptText = official ? "" : String((lang === "en" ? savedScript.script_en : savedScript.script_fa) || "").trim();
    // which pages get a screenshot: as asked in the form (Nov 19 2026), else as the story had, else page 1
    const wantShots = cleanShots(Array.isArray(askedShots) ? askedShots : saved && saved.shots, MAX_PAGES);
    const brief = scriptText || official ? null : await briefFor(topic, sourceText);
    const written = await writeStory(topic, count, [hint, note].filter(Boolean).join("\n"), sourceText, revise ? saved : null, lang, { script: scriptText, brief });
    const story = {
      pages: written.pages,
      caption: written.caption,
      count: written.pages.length,
      shots: cleanShots(wantShots, written.pages.length),
      notes: note,
      sent: {},
      bg: cleanBg(bg || (saved && saved.bg)),
      template: cleanTemplate(template || (saved && saved.template)),
      // «خبر فوری» would be wrong on an explainer; the template says «نکته مهم».
      evergreen: !!topic.evergreen,
      date: String(topic.date || topic.published || "").slice(0, 10),
      // The same source: its earlier screenshots are reused.
      masthead_url: (saved && saved.masthead_url) || "",
      source_label: official ? "" : (saved && saved.source_label) || "",
      lang,
    };
    // a court story names its case with its citation on every page
    if (!official) applyCaseRef(topic, story, sourceText);
    job.result = { stage: "screenshots", ...story };
    if (official) story.source_url = official.url;
    await captureShots(shotTopic, story, (saved && saved.source_url || "") === (story.source_url || "") ? (saved && saved.pages) || [] : []);
    // A template with a photo: an AI picture of the subject per page.
    if (templateMeta(story.template).photo) {
      job.result = { stage: "photos", ...story };
      await fillStoryPhotos(topic, story, templateMeta(story.template));
    }
    job.result = { stage: "drawing", ...story };
    await saveMaterial(M, topic, story).catch(() => {});
    await drawStory(story, () => {
      job.result = { stage: "drawing", ...story, pages: story.pages.map((p) => ({ ...p })) };
    });
    await saveMaterial(M, topic, story).catch(() => {});
    return { stage: "done", ...story };
  },

  // Draw again the pages without an image (a page that failed to render),
  // or every page in a new background colour or template. The text stays as it is.
  async story_draw(job, { topic, bg, template, lang }) {
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("story", lang)];
    if (!saved) throw new Error("no story saved for this topic");
    const story = { ...saved, pages: saved.pages.map((p) => ({ ...p })) };
    const tpl = template ? cleanTemplate(template) : cleanTemplate(saved.template);
    if ((bg && bg !== saved.bg) || tpl !== cleanTemplate(saved.template)) {
      if (bg) story.bg = cleanBg(bg);
      story.template = tpl;
      for (const p of story.pages) p.image_url = "";
    }
    if (templateMeta(story.template).photo && story.pages.some((p) => !p.photo_url)) {
      job.result = { stage: "photos", ...story };
      await fillStoryPhotos(topic, story, templateMeta(story.template));
      for (const p of story.pages) if (p.photo_url) p.image_url = "";
    }
    job.result = { stage: "drawing", ...story };
    await drawStory(story, () => {
      job.result = { stage: "drawing", ...story, pages: story.pages.map((p) => ({ ...p })) };
    });
    await saveMaterial(materialOf("story", lang), topic, story);
    return { stage: "done", ...story };
  },

  // A page's picture in a template that has one: made again by the AI
  // (with the team's note), or replaced by a picture they uploaded (`url`,
  // from /api/story/upload). Only that page is drawn again.
  async story_photo(job, { topic, num, note, url, lang }) {
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("story", lang)];
    if (!saved) throw new Error("no story saved for this topic");
    const story = { ...saved, pages: saved.pages.map((p) => ({ ...p })) };
    const pg = story.pages.find((p) => p.num === Number(num));
    if (!pg) throw new Error("no such page");
    const meta = templateMeta(story.template);
    if (url) {
      if (!/^https?:\/\//.test(String(url))) throw new Error("bad picture link");
      pg.photo_url = String(url);
      pg.photo_note = "";
    } else {
      pg.photo_url = await makeStoryPhoto(topic, pg, { shape: meta.photo || "portrait", look: meta.look, note });
      pg.photo_note = String(note || "").slice(0, 300);
    }
    pg.photo_error = "";
    const keep = story.pages.map((p) => p.image_url);
    pg.image_url = "";
    try {
      await drawStory(story);
    } catch (e) {
      story.pages.forEach((p, i) => p !== pg && (p.image_url = keep[i]));
      throw e;
    }
    await saveMaterial(materialOf("story", lang), topic, story);
    return { stage: "done", ...story };
  },

  // One page changed from its pencil: typed text or an instruction; only
  // that page is drawn again.
  // `manual`: the page's hand-drawn layout (or null to go back to the automatic one); then only
  // that page is drawn again, its words unchanged.
  async story_page(job, { topic, num, headline, body, instruction, manual, design, layout, sizes, shot, lang }) {
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("story", lang)];
    if (!saved) throw new Error("no story saved for this topic");
    const story = { ...saved, pages: saved.pages.map((p) => ({ ...p })) };
    // the page's screenshot turned on or off (📷 under it)
    if (typeof shot === "boolean") {
      await setPageShot(topic, story, num, shot);
      await saveMaterial(materialOf("story", lang), topic, story);
      return { stage: "done", ...story };
    }
    // a design request written in the hand designer: laid out again by rule from what it asks
    if (design) {
      await designStoryPage(topic, story, num, { request: design, layout, sizes });
      await saveMaterial(materialOf("story", lang), topic, story);
      return { stage: "done", ...story };
    }
    if (manual !== undefined) {
      const pg = story.pages.find((p) => p.num === Number(num));
      if (!pg) throw new Error("no such page");
      const m = cleanPageManual(manual);
      if (m) pg.manual = m;
      else delete pg.manual;
      pg.image_url = "";
      await drawStory(story);
      await saveMaterial(materialOf("story", lang), topic, story);
      return { stage: "done", ...story };
    }
    await editStoryPage(topic, story, num, { headline, body, instruction });
    await saveMaterial(materialOf("story", lang), topic, story);
    return { stage: "done", ...story };
  },

  async story_send(job, { topic, target, lang }) {
    const entry = await getEntry(keyOf(topic));
    const saved = entry && entry.materials[materialOf("story", lang)];
    if (!saved) throw new Error("no story saved for this topic");
    const where = target === "public" ? "public" : "review";
    const r = await sendStory(saved, where);
    const sent = { ...(saved.sent || {}), [where]: Date.now() };
    await saveMaterial(materialOf("story", lang), topic, { ...saved, sent }).catch(() => {});
    return { sent, ...r };
  },

  // English video, through the n8n workflow (see lib/video.js). Inactive
  // until VIDEO_WORKFLOW_URL is set. The page sends the final script as
  // edited plus the options; the workflow reports back to /api/video/callback.
  // A post shared to the "twin video" address (Hamed, Nov 12 2026: "I share a video and the system rephrases it
  // and makes a video with my character"; Nov 13: "prepare the script, then I confirm the script and the
  // benchmark video"): the post becomes a topic as any share does and the scripts are written from what it says
  // in Hamed's voice (the same step as ✓, so the same grounding). It stops there: the notification opens the
  // topic's English video sheet on that script, where he edits it, picks the sample and starts the render.
  async share_video(job, { links, note, shared_by }) {
    job.result = { stage: "reading" };
    const { topic, unread } = await runners.custom_news(job, { links, note, images: [], shared_by });
    // nothing to write the script from: the card is saved and takes the saved video
    if (unread) {
      job.result = { topic };
      throw new Error("the post could not be read (" + topic.unread + "); its card is saved: upload the saved video on it");
    }
    job.result = { stage: "writing", topic };
    const s = await runners.script(job, { topic, picked: true });
    if (!String(s.en || "").trim()) throw new Error(s.enError || "the English script came back empty");
    return { topic, script_en: s.en };
  },

  // A twin video HeyGen already made for this topic (the n8n way, before Dec 5 2026), brought into
  // Video Editing as a project, as it is: nothing is rendered again.
  async video_import(job, { topic, by_uid }) {
    const user = twinInEditing() && by_uid ? await twinOwner(by_uid) : null;
    if (!user) throw new Error("Video Editing is not switched on for this account");
    const entry = await getEntry(keyOf(topic)).catch(() => null);
    const saved = (entry && entry.materials.video) || {};
    // asked twice (two devices, a second tap): the project it already has
    if (saved.project_id) return saved;
    const id = (String(saved.page_url || "").match(/heygen\.com\/videos\/([0-9a-f]{32})/) || [])[1];
    if (!id) throw new Error("this topic has no finished HeyGen video to bring in");
    const { createProject } = await import("./editing/projects.js");
    const req = saved.request || {};
    const ratio = (req.format && req.format.aspect_ratio) || "9:16";
    const project = await createProject(user, {
      start: "twin",
      title: twinTitle(topic),
      kind: ratio === "16:9" ? "youtube" : "reel",
      topic: String(topic.title_fa || topic.title_en || "").slice(0, 200),
      topic_key: keyOf(topic),
      settings: { twin: { heygen_video_id: id, script: req.script_en || "", look_id: req.look_id || "", aspect_ratio: ratio } },
    });
    const record = { ...saved, project_id: project.id, heygen_url: saved.page_url, page_url: `/editing/p/${project.id}`, updated_at: Date.now() };
    await saveMaterial("video", topic, record).catch(() => {});
    return record;
  },

  async video(job, { topic, video, by_uid }) {
    const user = twinInEditing() && by_uid ? await twinOwner(by_uid) : null;
    if (!user && !videoWorkflowEnabled()) throw new Error("the video workflow is not connected yet");
    const req = videoRequestFrom(video || {});
    // Samples come only from the team's Benchmarks folder (Hamed, Oct 24 2026).
    if (req.benchmark.url) {
      const folder = await listBenchmarks().catch(() => null);
      if (folder && !folder.some((v) => v.id === driveIdOf(req.benchmark.url))) throw new Error("choose the sample from the Benchmarks folder");
    }
    await setStatus(topic, "active").catch(() => {});
    // A Video Editing project (Hamed, Dec 5 2026): voiced like a dub, reviewed and edited there. No
    // HeyGen captions on this path: subtitles are the project's own Subtitles step.
    if (user) {
      const { createProject } = await import("./editing/projects.js");
      const project = await createProject(user, {
        start: "twin",
        title: twinTitle(topic),
        kind: req.format.aspect_ratio === "16:9" ? "youtube" : "reel",
        topic: String(topic.title_fa || topic.title_en || "").slice(0, 200),
        topic_key: keyOf(topic),
        settings: { twin: { script: req.script_en, look_id: req.look_id, aspect_ratio: req.format.aspect_ratio } },
      });
      const record = { status: "requested", request_id: project.id, request: req, requested_at: Date.now(), requested_by: by_uid || "", project_id: project.id, page_url: `/editing/p/${project.id}` };
      await saveMaterial("video", topic, record).catch(() => {});
      return record;
    }
    const { request_id, response } = await requestVideo(topic, keyOf(topic), req);
    // requested_by: who is told on their phone when HeyGen has made it (/api/video/callback)
    const record = { status: "requested", request_id, request: req, requested_at: Date.now(), requested_by: by_uid || "", response };
    await saveMaterial("video", topic, record).catch(() => {});
    return record;
  },
};

const twinTitle = (topic) => ("EN - " + String(topic.title_en || topic.source_title || topic.title_fa || "Twin video")).slice(0, 120);
// Who a twin project belongs to: the signed-in person who asked for the video.
async function twinOwner(uid) {
  const { get } = await import("./editing/store.js");
  const u = (await get(`users/${String(uid).replace(/[^a-z0-9-]/gi, "")}.json`).catch(() => null))?.data;
  return u && u.active !== false ? u : null;
}

// The saved news post, without the record's bookkeeping fields.
async function savedPost(topic, lang) {
  const entry = await getEntry(keyOf(topic)).catch(() => null);
  const m = (entry && entry.materials[materialOf("telegram", lang)]) || {};
  const { text = "", link = null, image_url = "", kept = "", notes = "", sent = 0, sent_to = "", image_edits = [] } = m;
  return { text, link, image_url, kept, notes, sent, sent_to, image_edits };
}

// The English version of each step is its own job kind ("carousel@en"), so the Persian and the
// English one of the same topic can run side by side and the page tells them apart.
export const LANG_KINDS = ["article", "publish", "telegram_write", "telegram_save", "telegram_image", "telegram_send", "carousel", "carousel_slide", "carousel_read", "carousel_send", "story", "story_draw", "story_photo", "story_page", "story_send"];
for (const k of LANG_KINDS) runners[k + "@en"] = (job, payload) => runners[k](job, { ...payload, lang: "en" });
// A script note follows the script's own tab, not the content language: each language keeps its
// own latest rewrite on the page.
runners["script_fix@en"] = (job, payload) => runners.script_fix(job, { ...payload, lang: "en" });

export const JOB_KINDS = Object.keys(runners);

// What a finished job is called on the phone (lib/push). Only steps that make something: saves,
// sends and "learn" are the person's own quick clicks and stay quiet.
const MADE = {
  script: ["اسکریپت", "Script"], script_en: ["اسکریپت انگلیسی", "English script"], script_fix: ["اسکریپت بازنویسی‌شده", "Rewritten script"],
  article: ["مقالهٔ وبلاگ", "Blog article"], publish: ["پیش‌نویس وردپرس", "WordPress draft"],
  telegram_write: ["پست تلگرام", "Telegram post"], telegram_image: ["تصویر پست تلگرام", "Telegram picture"],
  carousel: ["کاروسل", "Carousel"], carousel_slide: ["اسلاید کاروسل", "Carousel slide"],
  story: ["استوری", "Story"], story_draw: ["استوری", "Story"], story_photo: ["عکس استوری", "Story photo"], story_page: ["صفحهٔ استوری", "Story page"],
  research: ["تحقیق", "Research"], custom_news: ["خبر از منابع خودت", "News from your sources"], share_fill: ["خبر از ویدیوی ذخیره‌شده", "News from the saved video"],
  remake: ["نسخهٔ امروزیِ پست قدیمی", "Today's version of an old post"],
  visa_scan: ["خبر ویزا (خواندن تصویرها)", "Visa news (pictures read)"], visa_fix: ["خبر ویزا", "Visa news"],
  visa_restyle: ["استوری خبر ویزا", "Visa news story"], visa_story: ["استوری خبر ویزا", "Visa news story"],
  video: ["درخواست ویدیوی انگلیسی", "English video request"],
  share_video: ["اسکریپت ویدیوی دیجیتال‌توین", "Twin video script"],
};

function notifyJob(job, payload) {
  const base = job.kind.replace(/@en$/, "");
  const name = MADE[base];
  if (!name || !payload) return;
  const en = job.kind.endsWith("@en");
  const topic = payload.topic || (job.result && job.result.topic) || null;
  const title = (topic && (topic.title_fa || topic.title_en)) || (payload.article && payload.article.title_fa) || "";
  const ok = job.status === "done";
  // a video request only starts HeyGen; its own notification comes when the video is ready
  if (base === "video" && ok) return;
  const label = (i) => name[i] + (en ? (i ? " (English)" : " (انگلیسی)") : "");
  // a shared post that could not be read still has its card: say so, and that the video goes on it
  if (topic && topic.unread && (ok || base === "share_video")) {
    notifyLater([payload.by_uid], {
      title: ["کارت ساخته شد، ولی پست خونده نشد", "Card made, but the post could not be read"],
      body: [`ویدیوی ذخیره‌شده رو روی کارت بذار تا نوشته بشه.\n${topic.unread}`, `Upload the saved video on the card to write it.\n${topic.unread}`],
      url: "/?t=" + encodeURIComponent(topicKeyOf(topic)),
      tag: `job-${base}-${job.key}`,
    }, { except: "" });
    return;
  }
  notifyLater([payload.by_uid], {
    title: ok ? [`${label(0)} آماده است`, `${label(1)} is ready`] : [`${label(0)} ساخته نشد`, `${label(1)} failed`],
    body: ok ? title : [`${title}\n${job.error}`.trim(), `${title}\n${job.error}`.trim()],
    // a twin-video script opens straight on the video sheet: check the script, pick the sample, make it
    url: topic ? "/?t=" + encodeURIComponent(topicKeyOf(topic)) + (base === "share_video" && ok ? "&video=1" : "") : "/",
    tag: `job-${base}-${job.key}`,
  }, { except: "" });
}

function prune() {
  const cutoff = Date.now() - KEEP_MS;
  for (const [id, j] of store) if ((j.finishedAt || j.startedAt) < cutoff) store.delete(id);
}

// What the browser is allowed to see.
export function publicJob(j) {
  return {
    id: j.id,
    kind: j.kind,
    key: j.key,
    status: j.status,
    result: j.result || null,
    error: j.error || "",
    startedAt: j.startedAt,
    finishedAt: j.finishedAt || 0,
  };
}

export function startJob(kind, key, payload) {
  if (!runners[kind]) throw new Error("unknown job kind: " + kind);
  prune();

  // Same step for the same topic already in flight: join it instead of paying
  // for a second copy (a double tap, or a page that reloaded and asked again).
  for (const j of store.values()) {
    if (j.status === "running" && j.kind === kind && j.key === key) return j;
  }
  let running = 0;
  for (const j of store.values()) if (j.status === "running") running++;
  if (running >= MAX_RUNNING) throw new Error("too many jobs running; wait for one to finish");

  const job = {
    id: globalThis.crypto.randomUUID(),
    kind,
    key,
    status: "running",
    result: null,
    error: "",
    startedAt: Date.now(),
    finishedAt: 0,
  };
  store.set(job.id, job);

  // Deliberately not awaited: this is what lets the work outlive the request.
  runners[kind](job, payload)
    .then((result) => {
      job.result = result;
      job.status = "done";
    })
    .catch((e) => {
      job.error = String(e?.message || e);
      job.status = "error";
    })
    .finally(() => {
      job.finishedAt = Date.now();
      notifyJob(job, payload);
    });

  return job;
}

export function getJobs(ids) {
  const found = [];
  const missing = [];
  for (const id of ids) {
    const j = store.get(id);
    if (j) found.push(publicJob(j));
    else missing.push(id);
  }
  return { jobs: found, missing };
}

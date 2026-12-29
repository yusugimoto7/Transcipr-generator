// What a video says, as text: a reel, TikTok, YouTube video or Short, X or Facebook video has no
// article to read, and scraping its page gives the site's chrome and comments instead (Hamed,
// Oct 24 2026: a reel's "original text" was Instagram's login prompts and other people's
// comments). lib/news.js fetchArticleText returns the transcript for such links.
//
// Three ways, cheapest first (Oct 28 2026, after Supadata's free 100 credits a month proved to be
// about fifty reels, Hamed asked for a way without that cost):
//   1. the file itself (lib/video-file.js: X's public endpoint, Meta's official API for the
//      followed creators) transcribed by Groq's Whisper (GROQ_API_KEY, free: eight hours of audio
//      a day), else by the team's OpenAI account (gpt-4o-mini-transcribe, about a third of a cent
//      a minute; on by USE_OPENAI). Instagram and X videos go this way, and TikTok's since Dec 13
//      2026 (the file's address from a free public reader, lib/social/tiktok.js).
//   2. YouTube: Google's own Gemini API reads a public YouTube video from its link (GEMINI_API_KEY,
//      free tier: eight hours of YouTube video a day; Hamed, Nov 29 2026: «when Supadata's credits
//      run out we can do nothing, I don't want it that way»). Its official way, no download.
//   3. Supadata (SUPADATA_API_KEY, the n8n script bot's service) for what is left: Facebook, a TikTok
//      the free reader could not read. Never YouTube (Dec 29 2026, YouTube API compliance): a YouTube
//      video Gemini could not read has no transcript.
// A transcript is kept a day, so a card, its script and its article pay once.

import { openaiEnabled, openaiTranscribeVideo } from "./openai.js";
import { videoFileUrl, downloadVideo } from "./video-file.js";

const API = "https://api.supadata.ai/v1";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const GROQ = "https://api.groq.com/openai/v1/audio/transcriptions";
const KEEP_MS = 24 * 60 * 60 * 1000;
const cache = globalThis.__videoTranscripts || (globalThis.__videoTranscripts = new Map()); // url -> { text, ts, how } | { pending }
// How many each way did today, for the status pages.
const tally = globalThis.__videoTranscriptTally || (globalThis.__videoTranscriptTally = { day: "", groq: 0, openai: 0, gemini: 0, supadata: 0, none: 0 });
if (tally.gemini === undefined) tally.gemini = 0;

export function supadataEnabled() {
  return !!process.env.SUPADATA_API_KEY;
}
export function groqEnabled() {
  return !!process.env.GROQ_API_KEY;
}
export function geminiEnabled() {
  return !!process.env.GEMINI_API_KEY;
}
export function transcriptsEnabled() {
  return groqEnabled() || openaiEnabled() || geminiEnabled() || supadataEnabled();
}
export function transcriptWays() {
  return [groqEnabled() && "groq", openaiEnabled() && "openai", geminiEnabled() && "gemini", supadataEnabled() && "supadata"].filter(Boolean);
}
export function transcriptTally() {
  const day = new Date().toISOString().slice(0, 10);
  if (tally.day !== day) Object.assign(tally, { day, groq: 0, openai: 0, gemini: 0, supadata: 0, none: 0 });
  return { ...tally };
}
function count(how) {
  transcriptTally();
  tally[how] = (tally[how] || 0) + 1;
}

export function isVideoUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch (_) {
    return false;
  }
  const h = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const p = u.pathname;
  if (h === "instagram.com") return /^\/(reel|reels|tv|p)\//.test(p);
  if (h === "tiktok.com" || h.endsWith(".tiktok.com")) return true;
  if (h === "youtu.be") return true;
  if (h === "youtube.com" || h.endsWith(".youtube.com")) return /^\/(watch|shorts|live)/.test(p);
  if (h === "x.com" || h === "twitter.com") return /\/status\/\d+/.test(p);
  if (h === "facebook.com" || h === "fb.watch") return h === "fb.watch" || /\/(reel|videos|watch)/.test(p);
  return false;
}

// ── 1. the file, transcribed by Groq or OpenAI ───────────────────────────────
async function groqTranscribe(buf, type, language, name = "video.mp4") {
  const form = new FormData();
  form.append("file", new Blob([buf], { type }), name);
  form.append("model", process.env.GROQ_TRANSCRIBE_MODEL || "whisper-large-v3");
  form.append("response_format", "text");
  form.append("temperature", "0");
  if (language) form.append("language", language);
  const res = await fetch(GROQ, { method: "POST", headers: { Authorization: "Bearer " + process.env.GROQ_API_KEY }, body: form, signal: AbortSignal.timeout(120000) });
  const text = await res.text();
  if (!res.ok) throw new Error("groq " + res.status + " " + text.slice(0, 160));
  return text.trim();
}

// `lang` is a hint from the post's caption ("fa" / "en"); a wrong hint is worse than none, so it is
// passed only when the caption was clearly Farsi.
async function fromFile(url, { video_url, lang }) {
  if (!groqEnabled() && !openaiEnabled()) return null;
  const fileUrl = await videoFileUrl(url, { video_url });
  if (!fileUrl) {
    // says which Instagram videos have no free way (not a followed creator's, or Meta named no file)
    if (/instagram\.com/.test(url)) console.log("[transcript] no file known for", url);
    return null;
  }
  const file = await downloadVideo(fileUrl);
  if (!file) return null;
  const language = lang === "fa" ? "fa" : undefined;
  if (groqEnabled()) {
    try {
      const t = await groqTranscribe(file.buf, file.type, language, file.name);
      count("groq");
      return { text: t, how: "groq" };
    } catch (e) {
      console.log("[transcript] groq failed:", String(e.message || e).slice(0, 160));
      if (!openaiEnabled()) throw e;
    }
  }
  const t = await openaiTranscribeVideo(file.buf, file.name || "video.mp4", { language });
  count("openai");
  return { text: t, how: "openai" };
}

// A sound file the team uploaded, transcribed the same way (Groq, else OpenAI).
export async function transcribeAudio(buf, { name = "audio.mp3", type = "audio/mpeg", lang = "" } = {}) {
  if (!groqEnabled() && !openaiEnabled()) throw new Error("no transcription service is set up on the server (GROQ_API_KEY or OpenAI)");
  const language = lang === "fa" ? "fa" : undefined;
  if (groqEnabled()) {
    try {
      const t = await groqTranscribe(buf, type, language, name);
      count("groq");
      return t;
    } catch (e) {
      console.log("[transcript] groq failed:", String(e.message || e).slice(0, 160));
      if (!openaiEnabled()) throw e;
    }
  }
  const t = await openaiTranscribeVideo(buf, name, { language });
  count("openai");
  return t;
}

// ── 2. Supadata ──────────────────────────────────────────────────────────────
const plain = (content) =>
  typeof content === "string" ? content.trim() : Array.isArray(content) ? content.map((s) => (s && s.text) || "").join(" ").trim() : "";

// The service answers "Limit Exceeded" both when its monthly credits are spent and when two
// requests land in the same second (the free plan allows one; the social lane, a script and a
// job's status checks can coincide). Requests therefore wait their turn, a little over a second
// apart, and one that is refused for its rate is asked again once.
const GAP_MS = Number(process.env.SUPADATA_GAP_MS) || 1100;
const turn = globalThis.__supadataTurn || (globalThis.__supadataTurn = { next: Promise.resolve(), last: 0 });
function inTurn(fn) {
  const run = turn.next.then(async () => {
    const wait = turn.last + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    turn.last = Date.now();
  });
  turn.next = run.catch(() => {});
  return run.then(fn);
}

export { call as supadataCall };
async function call(path, params, timeoutMs = 30000) {
  for (let attempt = 0; ; attempt++) {
    const res = await inTurn(() =>
      fetch(API + path + (params ? "?" + new URLSearchParams(params) : ""), {
        headers: { "x-api-key": process.env.SUPADATA_API_KEY },
        signal: AbortSignal.timeout(timeoutMs),
      })
    );
    const d = await res.json().catch(() => ({}));
    if (res.status === 429 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 2500));
      continue;
    }
    if (!res.ok && res.status !== 202) throw new Error((d && (d.message || d.error)) || `transcript service ${res.status}`);
    return d;
  }
}

// The plan and this month's credits ({ plan, max, used }), or null; asked at most every ten minutes.
const credits = globalThis.__supadataCredits || (globalThis.__supadataCredits = { at: 0, value: null });
export async function transcriptCredits({ fresh = false } = {}) {
  if (!supadataEnabled()) return null;
  if (!fresh && credits.value && Date.now() - credits.at < 10 * 60 * 1000) return credits.value;
  try {
    const d = await call("/me", null, 15000);
    if (d && Number.isFinite(Number(d.maxCredits))) credits.value = { plan: String(d.plan || ""), max: Number(d.maxCredits), used: Number(d.usedCredits) || 0 };
  } catch (_) {}
  credits.at = Date.now();
  return credits.value;
}

// ── 2. Gemini, for YouTube ───────────────────────────────────────────────────
const isYouTube = (url) => {
  try {
    const h = new URL(url).hostname.replace(/^www\.|^m\./, "");
    return h === "youtube.com" || h === "youtu.be" || h.endsWith(".youtube.com");
  } catch (_) {
    return false;
  }
};
// The API only takes a watch link: a Short or youtu.be link is turned into one.
function watchUrl(url) {
  const u = new URL(url);
  const id = u.hostname.endsWith("youtu.be") ? u.pathname.slice(1).split("/")[0] : u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/) || [])[1];
  return id ? "https://www.youtube.com/watch?v=" + id : url;
}
// Model names change with Google's releases, so the newest Flash model the key can use is asked
// for once (GEMINI_MODEL overrides it).
const gem = globalThis.__geminiModel || (globalThis.__geminiModel = { name: "", at: 0 });
async function geminiModel() {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL.replace(/^models\//, "");
  if (gem.name && Date.now() - gem.at < 24 * 3600 * 1000) return gem.name;
  try {
    const res = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { "x-goog-api-key": process.env.GEMINI_API_KEY }, signal: AbortSignal.timeout(15000) });
    const d = await res.json();
    const ok = (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /flash/i.test(m.name) && !/lite|image|tts|live|audio|thinking|preview|exp/i.test(m.name));
    const ver = (n) => Number((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
    ok.sort((a, b) => ver(b.name) - ver(a.name));
    if (ok[0]) Object.assign(gem, { name: ok[0].name.replace(/^models\//, ""), at: Date.now() });
  } catch (e) {
    console.log("[transcript] gemini models:", String(e.message || e).slice(0, 120));
  }
  return gem.name || "gemini-2.5-flash";
}
async function fromGemini(url, lang) {
  if (!geminiEnabled() || !isYouTube(url)) return null;
  const model = await geminiModel();
  const ask = `Transcribe everything spoken in this video, word for word, in the language it is spoken in${lang === "fa" ? " (Persian)" : ""}. Also copy, word for word, any question or text shown on screen that the speaker answers or reads, marked [On screen: ...]. Plain text only: no timestamps, no summary, no comments of your own. If nothing is spoken, answer exactly: NO SPEECH`;
  const res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ file_data: { file_uri: watchUrl(url) } }, { text: ask }] }], generationConfig: { temperature: 0 } }),
    signal: AbortSignal.timeout(180000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${String((d.error && d.error.message) || "").slice(0, 160)}`);
  let text = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).map((p) => p.text || "").join("").trim();
  if (/^NO SPEECH\.?$/i.test(text)) text = "";
  count("gemini");
  return { text, how: "gemini" };
}

// ── 3. Supadata ──────────────────────────────────────────────────────────────
async function fromSupadata(url, waitMs) {
  if (!supadataEnabled()) return null;
  // Fetching a reel before transcribing it can take the service the better part of a minute.
  const first = await call("/transcript", { url, text: "true", mode: "auto" }, 75000);
  let text = plain(first.content);
  if (!text && first.jobId) {
    const until = Date.now() + waitMs;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 5000));
      const job = await call("/transcript/" + encodeURIComponent(first.jobId));
      if (job.status === "completed") {
        text = plain(job.content);
        break;
      }
      if (job.status === "failed") throw new Error("the video could not be transcribed: " + (job.error || "unknown"));
    }
  }
  count("supadata");
  return { text, how: "supadata" };
}

// ── the transcript ───────────────────────────────────────────────────────────
// "" when the video has none (no speech, private, deleted) or no way is set up. `video_url` is
// the file when the caller already knows it (the followed creators' reels), `lang` the caption's
// language. A long Supadata job is waited for up to `waitMs`, and a later call picks it up.
// `fileOnly` keeps the paid service out of it (the voice study reads the page's own files).
export async function videoTranscript(url, { waitMs = 90000, video_url = "", lang = "", fileOnly = false } = {}) {
  if (!transcriptsEnabled() || !isVideoUrl(url)) return "";
  const hit = cache.get(url);
  if (hit && hit.text !== undefined && Date.now() - hit.ts < KEEP_MS) return hit.text;
  if (hit && hit.pending) return hit.pending;
  const pending = (async () => {
    let got = null;
    try {
      got = await fromFile(url, { video_url, lang });
    } catch (e) {
      console.log("[transcript] file way failed:", url, String(e.message || e).slice(0, 160));
    }
    if (!got && !fileOnly) {
      try {
        got = await fromGemini(url, lang);
      } catch (e) {
        console.log("[transcript] gemini failed:", url, String(e.message || e).slice(0, 200));
      }
    }
    // YouTube is read only through Google's own API (Gemini); never through a third-party service
    // that fetches YouTube for us (YouTube API compliance, Dec 29 2026)
    if (!got && !fileOnly && !isYouTube(url)) got = await fromSupadata(url, waitMs);
    if (!got) {
      count("none");
      return { text: "", how: "none" };
    }
    return got;
  })();
  cache.set(url, { pending: pending.then((g) => g.text) });
  try {
    const got = await pending;
    cache.set(url, { text: got.text, ts: Date.now(), how: got.how });
    return got.text;
  } catch (e) {
    cache.delete(url);
    throw e;
  }
}

// Which way the last transcript of a video came, for logs ("groq" | "openai" | "gemini" | "supadata" | "none").
export function transcriptWay(url) {
  const hit = cache.get(url);
  return (hit && hit.how) || "";
}

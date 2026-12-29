// What a shared social post holds, as text (Hamed, Nov 7 2026: "any kind of post I share from X,
// TikTok, Instagram or YouTube must work, even videos"). A post's page is a login wall, so it is never
// scraped; each part comes the way the network itself hands it out:
//   the words   X's public embed endpoint (lib/video-file.js xPostText), TikTok's and YouTube's
//               official oEmbed, Meta's official API for a post of a followed Instagram creator
//               (lib/social/instagram.js instagramPost, free), and Supadata's metadata API for the
//               rest (any other Instagram caption only comes that way)
//   the video   its transcript (lib/video-transcript.js: the file itself for X and the followed
//               creators, else Supadata)
//   the page    the official page the post links to, read like any article
// Whatever could be read is kept: a caption without a transcript is still a source, and the reason
// for each part that failed is said plainly (no credits left, a private post) instead of "blocked".
import { xPostText } from "./video-file.js";
import { openaiEnabled, openaiSearch } from "./openai.js";
import { instagramAnyPost } from "./social/instagram.js";
import { tiktokPost } from "./social/tiktok.js";
import { videoTranscript, supadataEnabled, supadataCall, transcriptsEnabled } from "./video-transcript.js";

const KEEP_MS = 6 * 60 * 60 * 1000;
const cache = globalThis.__socialPosts || (globalThis.__socialPosts = new Map()); // url -> { at, value: Promise }

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile|vm|vt)\./, "");
  } catch (_) {
    return "";
  }
}

// Instagram's share links (instagram.com/share/<code>, Dec 23 2026: a reel shared from the phone came
// as one and was read as an ordinary page, «the page could not be read») only redirect to the post's
// own address, which every reader here knows. Only the redirect header is read, under the app's name.
export async function expandShareLink(url) {
  const u = String(url || "");
  if (!/^https?:\/\/(www\.)?(instagram\.com\/share\/|instagr\.am\/)/i.test(u)) return u;
  try {
    let cur = u;
    for (let i = 0; i < 3; i++) {
      const r = await fetch(cur, { redirect: "manual", headers: { "User-Agent": "SugimotoTopicBot/1.0 (+https://sugimoto-topic-engine.onrender.com)" }, signal: AbortSignal.timeout(10000) });
      const loc = r.headers.get("location");
      if (!loc || /login|challenge|checkpoint/i.test(loc)) break;
      cur = new URL(loc, cur).toString();
      if (/instagram\.com\/(p|reels?|tv)\//.test(cur)) return cur.split("?")[0];
    }
  } catch (_) {}
  return u;
}

// Which network a link belongs to, or "" for an ordinary page.
export function socialNetwork(url) {
  const h = hostOf(url);
  if (h === "x.com" || h === "twitter.com") return /\/status\/\d+/.test(url) ? "x" : "";
  if (h === "tiktok.com" || h.endsWith(".tiktok.com")) return "tiktok";
  if (h === "instagram.com" || h === "instagr.am") return /\/(p|reels?|tv)\//.test(url) ? "instagram" : "";
  if (h === "youtu.be" || h === "youtube.com" || h.endsWith(".youtube.com")) return /youtu\.be\/|\/(watch|shorts|live)/.test(url) ? "youtube" : "";
  if (h === "facebook.com" || h === "fb.watch" || h === "fb.com") return "facebook";
  if (h === "threads.net" || h === "threads.com") return "threads";
  return "";
}

const NAMES = { x: "X", tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube", facebook: "Facebook", threads: "Threads" };

async function oembed(net, url) {
  const api = net === "tiktok" ? "https://www.tiktok.com/oembed?url=" : net === "youtube" ? "https://www.youtube.com/oembed?format=json&url=" : "";
  if (!api) return null;
  const res = await fetch(api + encodeURIComponent(url), { signal: AbortSignal.timeout(12000) });
  if (!res.ok) return null;
  const d = await res.json().catch(() => null);
  return d ? { caption: String(d.title || "").trim(), author: String(d.author_unique_id || d.author_name || "").trim() } : null;
}

async function supadataMeta(url) {
  if (!supadataEnabled()) return null;
  const d = await supadataCall("/metadata", { url }, 45000);
  if (!d) return null;
  const a = d.author || {};
  const media = d.media || {};
  return {
    caption: [d.title, d.description].map((x) => String(x || "").trim()).filter(Boolean).filter((x, i, all) => !(i && all[0] && all[0].includes(x))).join("\n\n"),
    author: String(a.username || a.displayName || a.name || "").trim(),
    video: /video|reel|short/i.test(String(media.type || d.type || "")),
  };
}

const plainReason = (e) => {
  const m = String((e && e.message) || e || "");
  if (/limit exceeded|credit|quota|402/i.test(m)) return "the transcript service (Supadata) has no credits left this month";
  if (/private|not found|404|unavailable|removed/i.test(m)) return "the post is private, removed or not public";
  return m.slice(0, 140) || "unknown";
};

async function read(url, readPage) {
  const net = socialNetwork(url);
  const why = [];
  let caption = "", author = "", links = [], video = net === "tiktok" || net === "youtube" || /\/(reels?|tv|videos|watch|shorts)\b|fb\.watch/.test(url);
  let video_url = "", known = false, article = null;

  if (net === "x") {
    const p = await xPostText(url).catch((e) => {
      why.push("X: " + plainReason(e));
      return null;
    });
    if (p) {
      caption = p.text;
      links = p.links;
      video = p.video;
      article = p.article;
    }
  } else if (net === "instagram") {
    // A followed creator's post from the official API's last read, else any business or creator
    // account's through the same API (instagramAnyPost): its whole caption and its file, so neither
    // the caption nor the transcript needs the paid service.
    const ig = await instagramAnyPost(url).catch(() => null);
    if (ig) {
      caption = ig.caption;
      author = ig.author;
      video = ig.video;
      video_url = ig.video_url;
      known = true;
    }
  } else if (net === "tiktok") {
    // the caption, the account and the file from the free reader (lib/social/tiktok.js); Supadata is
    // asked only when it could not read the post
    const tt = await tiktokPost(url).catch((e) => {
      why.push("TikTok: " + plainReason(e));
      return null;
    });
    if (tt) {
      caption = tt.caption;
      author = tt.author;
      video_url = tt.video_url;
      video = true;
      known = !!(tt.caption || tt.video_url);
    } else why.push("the free TikTok reader could not read it (private, removed or a photo post)");
  } else {
    const o = await oembed(net, url).catch(() => null);
    if (o) (caption = o.caption), (author = o.author);
  }
  // Supadata's metadata: the only way to Instagram's and Facebook's captions, and fuller than oEmbed's
  // title for TikTok.
  // Never for YouTube: its words come from YouTube's own oEmbed and Google's API alone (YouTube API
  // compliance, Dec 29 2026).
  if (net !== "x" && net !== "youtube" && !known && (net === "instagram" || net === "facebook" || net === "threads" || caption.length < 200)) {
    try {
      const m = await supadataMeta(url);
      if (m) {
        if (m.caption.length > caption.length) caption = m.caption;
        author = author || m.author;
        video = video || m.video;
      }
    } catch (e) {
      why.push("caption: " + plainReason(e));
    }
  }
  if (!links.length) links = (caption.match(/https?:\/\/[^\s<>"'،)]+/g) || []).filter((u) => !socialNetwork(u));

  let transcript = "";
  if (video && transcriptsEnabled()) {
    try {
      transcript = await videoTranscript(url, { waitMs: 120000, video_url, lang: /[\u0600-\u06FF]/.test(caption) ? "fa" : "" });
      if (!transcript) why.push("the video has no speech that could be transcribed");
    } catch (e) {
      why.push("video: " + plainReason(e));
    }
  } else if (video) why.push("no transcript service is set up on the server");

  let page = "";
  if (links[0] && readPage) page = await readPage(links[0]).catch(() => "");
  // An X Article: its whole text from an open copy found by its exact title (an MP's statement on the
  // party's site, a Substack), kept only when that page carries the title itself.
  let copy = null;
  if (article && readPage) {
    copy = await articleCopy(article.title, readPage).catch(() => null);
    if (!copy) why.push("the X Article's full text is behind X's login and no open copy of it was found; only its title and first lines were read");
  }

  const parts = [];
  if (caption) parts.push(`[${NAMES[net] || "Post"}${author ? " post by @" + author.replace(/^@/, "") : " post"}]\n${caption}`);
  if (transcript) parts.push("[Video transcript]\n" + transcript);
  if (page) parts.push(`[Page the post links to: ${hostOf(links[0])}]\n${page}`);
  if (copy) parts.push(`[The same article, published openly: ${hostOf(copy.url)} (${copy.url})]\n${copy.text}`);
  // An Instagram post nobody could read: the one free way is the followed list.
  if (!parts.length && net === "instagram" && !known) why.push("Meta's API could not read it either (a personal account, or a post older than the account's last 50); upload the saved video in Studio → منابع خودم");
  return { text: parts.join("\n\n"), network: net, video, why };
}

const flat = (t) => String(t || "").toLowerCase().replace(/[’'‘`]/g, "").replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();

// The open copy of an X Article: the search model finds pages that carry its exact title, each is read
// here, and only one whose own text holds the title is taken (never the search model's words).
async function articleCopy(title, readPage) {
  if (!openaiEnabled() || flat(title).length < 20) return null;
  const { citations } = await openaiSearch(`Find web pages (not x.com or twitter.com) that publish the full text of the article titled exactly: "${title}". Prefer the author's own site, a party or government statement, a newsletter (Substack) or a news site that reprints it. List the page links.`);
  const urls = [...new Set((citations || []).map((c) => (c && (c.url || c)) || "").filter((u) => /^https?:\/\//.test(u) && !/(^|\.)(x|twitter)\.com\//.test(u.replace(/^https?:\/\//, ""))))].slice(0, 4);
  for (const url of urls) {
    const text = await readPage(url).catch(() => "");
    if (text && flat(text).includes(flat(title))) return { url, text };
  }
  return null;
}

// { text, network, video, why }; kept a few hours so the card and every step written from it read
// the post once. `readPage(url)` reads an ordinary page (lib/news.js fetchArticleText).
export function readSocialPost(url, { readPage } = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = read(url, readPage);
  cache.set(url, { at: Date.now(), value });
  value.then((r) => !r.text && cache.delete(url), () => cache.delete(url));
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return value;
}

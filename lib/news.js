// Real news ingest for the Topic Engine. Instead of asking an LLM to "search"
// (which guesses at recency and repeats), we pull real, dated articles from
// trusted immigration RSS/Atom feeds — the same approach as the n8n
// "News Ingest" workflow — then hand the fresh, real items to the model only to
// write the Farsi hooks.
//
// Feeds are fetched in parallel and per-feed failures are swallowed, so one
// dead feed never breaks the batch. Extra feeds can be added at runtime via the
// NEWS_FEED_URLS env var (comma-separated), X/Twitter accounts via X_FEED_URLS
// (comma-separated RSS URLs, e.g. from RSS.app), and YouTube channels via
// YOUTUBE_FEED_URLS (any YouTube URL — video, @handle or channel; the channel
// is resolved automatically) — all without a code change.

import Parser from "rss-parser";
import { CORE_FEEDS, YOUTUBE_SOURCES, SOCIAL_FEEDS, GNEWS } from "./feeds.js";
import { loadSources, sheetList } from "./sources.js";
import { videoTranscript, isVideoUrl, transcriptsEnabled } from "./video-transcript.js";
import { xPostText } from "./video-file.js";

function envFeeds(varName, label) {
  const raw = process.env[varName];
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((url) => ({ url, name: label }));
}

// A News row of the Sources sheet (lib/sources.js) as a feed. Social rows keep the name "Social",
// which is what makes ingest treat their items as posts named by their account.
function sheetFeed(row) {
  const type = String(row.type || "").toLowerCase();
  const link = String(row.link || "").trim();
  if (!link) return null;
  if (type === "google-news") return { url: /^https?:\/\//i.test(link) ? link : GNEWS(link), name: "Google News" };
  if (!/^https?:\/\//i.test(link)) return null;
  // An official account (IRCC, a province): a card from its post also notifies the team at once.
  // type x: an X account read through X's own public embed timeline (xTimelineFeed below), since
  // rss.app stopped making X feeds (Dec 10 2026); its posts are handled exactly like rss.app's.
  if (type === "rss.app" || type === "x") return { url: link, name: "Social", ...(/^\s*(government|official)/i.test(String(row.group || "")) ? { alert: true } : {}) };
  return { url: link, name: row.name || link };
}

export function allFeeds() {
  // The Sources sheet's News feeds when it lists any, else the lists in lib/feeds.js.
  const sheet = sheetList("feed");
  const base = sheet ? sheet.map(sheetFeed).filter(Boolean) : [...CORE_FEEDS, ...SOCIAL_FEEDS];
  // No Reddit topics (Hamed, Nov 5 2026), whatever a sheet row or an env list adds; the focus is social media.
  return [
    ...base,
    ...envFeeds("NEWS_FEED_URLS", "News"),
    ...envFeeds("X_FEED_URLS", "Social"),
  ].filter((f) => !/(^|\.)reddit\.com\b/i.test(String(f.url || "")));
}

// The followed YouTube channels' feeds alone (the social lane reads their videos too).
export async function youtubeFeeds() {
  return (await resolvedFeeds()).filter((f) => f.name === "YouTube");
}

// The social accounts alone (rss.app feeds): what the social lane polls every few minutes.
export async function socialFeeds() {
  await loadSources();
  return allFeeds().filter((f) => f.name === "Social");
}

const _ytFeedCache = new Map(); // input URL -> { feed, at } (a miss is asked again after an hour)

function youtubeFeedFromChannelId(id) {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
}

// The YouTube Data API (YouTube API compliance, Dec 29 2026: no YouTube page is fetched or parsed):
// with YOUTUBE_API_KEY when it is set, else the content calendar's connected channel's own sign-in,
// which may read any public channel. Neither on a machine (the harvest on GitHub) means no lookup.
async function youtubeData(resource, params, timeoutMs) {
  const q = new URLSearchParams(params);
  const headers = {};
  if (process.env.YOUTUBE_API_KEY) q.set("key", process.env.YOUTUBE_API_KEY);
  else {
    const t = await import("./calendar/channels/youtube.js").then((m) => m.accessToken()).catch(() => "");
    if (!t) return null;
    headers.Authorization = "Bearer " + t;
  }
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${resource}?${q}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

// Resolve a YouTube link to its channel's RSS feed. A feed or a /channel/UC… link needs nothing (every
// channel the app follows is saved that way); an @handle by channels.list?forHandle, a /user/ name by
// forUsername, a video link by videos.list. Returns null when it cannot be resolved: the source is
// then skipped, exactly like an unreachable feed.
export async function resolveYouTubeFeed(input, { timeoutMs = 8000 } = {}) {
  const url = String(input || "").trim();
  if (!url) return null;
  const hit = _ytFeedCache.get(url);
  if (hit && (hit.feed || Date.now() - hit.at < 3600000)) return hit.feed;

  let resolved = null;
  try {
    if (/\/feeds\/videos\.xml/.test(url)) resolved = url;
    else {
      const direct = url.match(/\/channel\/(UC[A-Za-z0-9_-]{22})/);
      const handle = url.match(/youtube\.com\/(@[A-Za-z0-9._-]{3,30})/);
      const user = url.match(/youtube\.com\/user\/([A-Za-z0-9._-]+)/);
      const video = url.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) || url.match(/[?&]v=([A-Za-z0-9_-]{11})/) || url.match(/\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
      let id = direct ? direct[1] : "";
      if (!id && handle) {
        const d = await youtubeData("channels", { part: "id", forHandle: handle[1] }, timeoutMs);
        id = (d && d.items && d.items[0] && d.items[0].id) || "";
      } else if (!id && user) {
        const d = await youtubeData("channels", { part: "id", forUsername: user[1] }, timeoutMs);
        id = (d && d.items && d.items[0] && d.items[0].id) || "";
      } else if (!id && video) {
        const d = await youtubeData("videos", { part: "snippet", id: video[1] }, timeoutMs);
        id = (d && d.items && d.items[0] && d.items[0].snippet && d.items[0].snippet.channelId) || "";
      }
      if (/^UC[A-Za-z0-9_-]{22}$/.test(id)) resolved = youtubeFeedFromChannelId(id);
    }
  } catch (_) {
    resolved = null;
  }
  _ytFeedCache.set(url, { feed: resolved, at: Date.now() });
  return resolved;
}

function youtubeInputs() {
  const extra = (process.env.YOUTUBE_FEED_URLS || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const sheet = sheetList("youtube");
  const base = sheet ? sheet.map((r) => r.link).filter(Boolean) : YOUTUBE_SOURCES;
  return [...new Set([...base, ...extra])];
}

// Feed list including YouTube, whose entries need an async lookup first.
// Unresolvable YouTube sources are dropped rather than surfaced as dead feeds.
export async function resolvedFeeds() {
  await loadSources();
  const yt = await Promise.all(
    youtubeInputs().map(async (u) => {
      const feed = await resolveYouTubeFeed(u);
      return feed ? { url: feed, name: "YouTube", from: u } : null;
    })
  );
  return [...allFeeds(), ...yt.filter(Boolean)];
}

const parser = new Parser({
  // YouTube's Atom feed carries the video description in media:group, not in
  // the standard content/summary fields, so ask for it explicitly — without it
  // every video item would reach the model as a bare title.
  customFields: {
    item: [
      ["media:group", "mediaGroup"],
      ["media:description", "mediaDescription"],
      // rss.app's social items: the picture (a reel's cover frame, a tweet's video thumbnail).
      ["media:content", "mediaContent", { keepArray: true }],
    ],
  },
});

// Feeds are fetched with our own fetch and handed to the parser as text, for
// two reasons. The old self-identifying bot user agent is exactly what
// Cloudflare-fronted outlets block from datacenter IPs, so present as a normal
// browser. And a failed fetch now reports its real HTTP status, so /api/feeds
// and the harvest log say "HTTP 403" instead of an opaque parser error.
const FEED_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8",
  "Accept-Language": "en-CA,en;q=0.9",
};

// An X account's last posts, from the public timeline X serves to its own "embed this account"
// widget (the same family as the embed the app reads single posts through), shaped like the
// feed rss.app used to give: the channel titled "Name (@handle) / X", each post with its text
// (short links expanded), its pictures and a video's thumbnail. rss.app no longer makes X feeds
// (Hamed, Dec 10 2026, after it refused IRCC's account). Retweets keep the original's words.
const X_PROFILE = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?(?:\?.*)?$/i;
const escXml = (t) => String(t || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function xTimelineFeed(url, timeoutMs) {
  const handle = url.match(X_PROFILE)[1];
  const res = await fetch(`https://syndication.twitter.com/srv/timeline-profile/screen-name/${handle}`, { signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": "Mozilla/5.0 (compatible; SugimotoTopicBot/1.0; +https://sugimotovisa.com)", Accept: "text/html" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const m = (await res.text()).match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("X gave no timeline");
  const entries = (((JSON.parse(m[1]).props || {}).pageProps || {}).timeline || {}).entries || [];
  const posts = entries.map((e) => e && e.content && e.content.tweet).filter(Boolean);
  if (!posts.length) throw new Error("X's timeline for @" + handle + " is empty");
  let name = handle;
  const items = posts.map((t0) => {
    const t = t0.retweeted_status || t0;
    const author = t0.user || {};
    if (author.name && String(author.screen_name || "").toLowerCase() === handle.toLowerCase()) name = author.name;
    let text = String(t.full_text || t.text || "");
    for (const u of ((t.entities || {}).urls || [])) if (u.url && u.expanded_url) text = text.split(u.url).join(u.expanded_url);
    const media = ((t.extended_entities || t.entities || {}).media || []);
    for (const md of media) if (md.url) text = text.split(md.url).join("");
    text = text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    const pics = media.map((md) => md.media_url_https).filter(Boolean);
    const id = t0.id_str || t.id_str;
    const html = `<p>${escXml(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>${media.some((md) => md.type === "video" || md.type === "animated_gif") ? '<a href="#">Video</a>' : ""}${pics.map((p) => `<img src="${escXml(p)}">`).join("")}`;
    const date = new Date(t0.created_at || t.created_at);
    return { title: text.split("\n")[0].slice(0, 300) || text.slice(0, 300), link: `https://x.com/${handle}/status/${id}`, guid: id, pubDate: date.toUTCString(), isoDate: date.toISOString(), content: html, contentSnippet: text, mediaContent: pics.map((p) => ({ $: { url: p, medium: "image" } })) };
  });
  return { title: `${name} (@${handle}) / X`, items };
}

async function loadFeed(url, timeoutMs = 10000) {
  if (X_PROFILE.test(url)) return xTimelineFeed(url, Math.max(timeoutMs, 15000));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: FEED_HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    return await parser.parseString(xml);
  } catch (e) {
    if (e && e.name === "AbortError") throw new Error("timeout");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}


// YouTube's channel feeds answer 404 or 500 to a burst of requests from a server (the harvest asks
// for sixty feeds at once from GitHub's machines; Oct 28 2026: 13 of 16 channels came back empty
// while the same feeds answered fine anywhere else, so about 6 videos a day never reached the
// app). They are asked one at a time, a failure is retried, and the channel's uploads playlist
// (the same videos through another endpoint) is the second way in.
const YT_CHANNEL_FEED = /youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]{22})/;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function loadYouTubeFeed(url) {
  const id = (url.match(YT_CHANNEL_FEED) || [])[1];
  const tries = id ? [url, `https://www.youtube.com/feeds/videos.xml?playlist_id=UU${id.slice(2)}`, url] : [url];
  let last;
  for (let i = 0; i < tries.length; i++) {
    try {
      return await loadFeed(tries[i]);
    } catch (e) {
      last = e;
      if (i < tries.length - 1) await pause(700 * (i + 1));
    }
  }
  throw last;
}
// Every feed settled, YouTube's one by one next to the rest in parallel.
async function loadAllFeeds(feeds) {
  const settle = (p) => p.then((value) => ({ status: "fulfilled", value }), (reason) => ({ status: "rejected", reason }));
  const out = new Array(feeds.length);
  await Promise.all([
    ...feeds.map((f, i) => (YT_CHANNEL_FEED.test(f.url) ? null : settle(loadFeed(f.url)).then((r) => (out[i] = r)))).filter(Boolean),
    (async () => {
      for (let i = 0; i < feeds.length; i++) {
        if (!YT_CHANNEL_FEED.test(feeds[i].url)) continue;
        out[i] = await settle(loadYouTubeFeed(feeds[i].url));
        await pause(250);
      }
    })(),
  ]);
  return out;
}

function hostSource(link, fallback) {
  try {
    let host = new URL(link).hostname.replace(/^www\./, "");
    const map = {
      "cicnews.com": "CIC News",
      "immigrationnewscanada.ca": "Immigration News Canada",
      "canada.ca": "IRCC",
      "canadim.com": "Canadim",
      "canadianimmigrant.ca": "Canadian Immigrant",
      "immigration.ca": "Immigration.ca",
      "schengenvisainfo.com": "SchengenVisaInfo",
      "youtube.com": "YouTube",
      "youtu.be": "YouTube",
      "x.com": "X",
      "twitter.com": "X",
      "nitter.net": "X",
    };
    return map[host] || fallback || host;
  } catch (_) {
    return fallback || "news";
  }
}

function mediaDescription(j) {
  const g = j.mediaGroup || {};
  const d = g["media:description"] || j.mediaDescription || j["media:description"];
  if (!d) return "";
  if (Array.isArray(d)) return String(d[0] && d[0]._ ? d[0]._ : d[0] || "");
  if (typeof d === "object") return String(d._ || "");
  return String(d);
}

function hostOf(u) {
  try {
    return new URL(u).hostname;
  } catch (_) {
    return "";
  }
}

function cleanSnippet(j) {
  const raw = (
    j.contentSnippet ||
    j.content ||
    j.summary ||
    j["content:encoded"] ||
    mediaDescription(j) ||
    ""
  ).toString();
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 900);
}

function platformOf(link) {
  const h = hostOf(link);
  if (/(^|\.)(x|twitter)\.com$/.test(h)) return "X";
  if (/(^|\.)facebook\.com$|(^|\.)fb\.com$/.test(h)) return "Facebook";
  if (/(^|\.)instagram\.com$/.test(h)) return "Instagram";
  return "Social";
}

// The legal boilerplate pages put under every post ("All content published on the social media
// pages of … does not constitute legal advice", then the same in Farsi, then hashtags) says
// nothing and must not reach a card. It is glued to the caption with no sentence break, so the
// caption is cut where it starts.
const DISCLAIMER_START = /[“"]?\s*(all content published on (the|our) social media|our content is intended for general|this (content|post|video) is (intended )?for general information|disclaimer\s*:)/i;
const DISCLAIMER_LINE = /not (serve as|constitute) legal advice|not legal advice|solely responsible for any (decisions|use|consequences)|مشاوره حقوقی.{0,4}محسوب نمی|مسئولیت هر ?گونه استفاده از این مطالب/;
export function dropDisclaimers(text) {
  let t = String(text || "");
  const at = t.search(DISCLAIMER_START);
  if (at >= 0) t = t.slice(0, at);
  return t
    .split(/(?<=[.!?؟])\s+/)
    .filter((s) => !DISCLAIMER_LINE.test(s))
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.\-–—•·|]+/, "")
    .trim();
}

function xAccountName(title) {
  const t = String(title || "").replace(/\s*\/\s*(Twitter|X)\s*$/i, "").replace(/\s+Page\s*$/i, "").trim();
  const m = t.match(/^(.*?)\s*\(@[^)]+\)\s*$/);
  return (m ? m[1] : t).replace(/\s+/g, " ").trim().slice(0, 60);
}

// The first link in a post that leads off X (t.co short links are followed when the page is read).
// The networks' own pages and their picture/video hosts. A post's page is a login wall and its
// picture is a JPEG: neither is ever "the page the post links to". (Oct 27 2026: every Instagram
// and Facebook post's "article text" was its cover picture read as text, so no card came of them.)
const SOCIAL_PAGE_HOST = /^([a-z0-9-]+\.)*(x\.com|twitter\.com|nitter\.[a-z]+|instagram\.com|threads\.net|facebook\.com|fb\.com|fb\.watch|tiktok\.com|rss\.app)$/i;
const MEDIA_HOST = /^([a-z0-9-]+\.)*(twimg\.com|cdninstagram\.com|fbcdn\.net|fbsbx\.com|tiktokcdn\.com|googleusercontent\.com|ytimg\.com)$/i;
export function isMediaUrl(url) {
  const h = hostOf(url);
  if (!h) return false;
  if (MEDIA_HOST.test(h)) return true;
  try {
    return /\.(jpe?g|png|gif|webp|mp4|m4v|mov|webm|m3u8)$/i.test(new URL(url).pathname);
  } catch (_) {
    return false;
  }
}
function linkedPage(j) {
  const html = String(j.content || j["content:encoded"] || j.summary || j.contentSnippet || "");
  const urls = [...html.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0].replace(/[.,;]+$/, ""));
  return urls.find((u) => !SOCIAL_PAGE_HOST.test(hostOf(u)) && !isMediaUrl(u)) || "";
}

// The pictures a social post carries (Hamed, Nov 5 2026: a tweet's photo shows in its topic): rss.app's
// media:content / enclosure and the <img> tags of its HTML, https only, without avatars, emoji and
// icons, at most four. A video's thumbnail counts too: it is the post's picture.
function postImages(j) {
  const urls = [];
  for (const m of Array.isArray(j.mediaContent) ? j.mediaContent : []) {
    const a = (m && m.$) || {};
    if (a.url && (!a.medium || a.medium === "image") && (!a.type || /^image\//i.test(a.type))) urls.push(a.url);
  }
  if (j.enclosure && j.enclosure.url && (!j.enclosure.type || /^image\//i.test(j.enclosure.type))) urls.push(j.enclosure.url);
  const html = String(j.content || j["content:encoded"] || "");
  for (const m of html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) urls.push(m[1]);
  const seen = new Set();
  return urls
    .map((u) => u.replace(/&amp;/g, "&").trim())
    .filter((u) => /^https:\/\//i.test(u) && !/profile_images|emoji|\/hashflags\/|favicon|avatar|\.svg(\?|$)|pixel|spacer/i.test(u))
    .filter((u) => !seen.has(u) && seen.add(u))
    .slice(0, 4);
}

// Whether a social post is a video (a reel, a tweet with a clip, a Facebook reel): then what it
// says is its transcript, not its caption. rss.app marks a tweet's clip with a "Video" link and
// a video thumbnail, and a reel's cover picture carries Instagram's "video…cover_frame" tag.
function postVideo(j, link) {
  const html = String(j.content || j["content:encoded"] || "");
  const media = (Array.isArray(j.mediaContent) ? j.mediaContent : []).map((m) => (m && m.$ && m.$.url) || "").join(" ");
  if (/\/(reel|reels|tv|videos|watch)\//i.test(link) || /(^|\.)(youtube\.com|youtu\.be|tiktok\.com)$/i.test(hostOf(link))) return true;
  if (/video_thumb|amplify_video|ext_tw_video/i.test(media + " " + html)) return true;
  if (/<a[^>]*>\s*(<br\s*\/?>\s*)*Video\s*(<br\s*\/?>\s*)*<\/a>/i.test(html)) return true;
  // Instagram's picture URL carries a base64 "efg" tag that names a video's cover frame.
  for (const m of (media + " " + html).matchAll(/[?&]efg=([A-Za-z0-9%_-]+)/g)) {
    try {
      if (/video|clips/i.test(Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8"))) return true;
    } catch (_) {}
  }
  return false;
}

// Text that is text: a picture or a video file read as a page is bytes, and a page of them once
// stood as a post's "article text". Letters must make up most of it.
export function isReadableText(text) {
  const t = String(text || "");
  if (!t.trim()) return false;
  if (/JFIF|Exif|Photoshop 3\.0|8BIM|\u0000/.test(t.slice(0, 400))) return false;
  const sample = t.slice(0, 1200);
  const bad = (sample.match(/[\ufffd\u0000-\u0008\u000e-\u001f]/g) || []).length;
  const letters = (sample.match(/[\p{L}\p{N}]/gu) || []).length;
  return bad < 5 && letters >= sample.length * 0.35;
}

function pubMs(j) {
  const raw = j.isoDate || j.pubDate || j.published || j.date || j.updated || "";
  if (!raw) return 0;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? 0 : t;
}

// Content-free items — media advisories, "minister to make an announcement",
// readouts, photo ops. These have NO substance to build a real topic/script
// on, so drop them at ingest (they're the #1 cause of invented content).
function isContentFree(title, snippet) {
  const t = (String(title || "") + " " + String(snippet || "")).toLowerCase();
  return (
    /to make an?\s+announcement|will make an?\s+announcement|to make announcements/.test(t) ||
    /media advisory|notice to media|media availability|photo opportunity|photo op\b|readout/.test(t) ||
    /minister[^.]*\bto\s+(visit|attend|hold|deliver remarks|participate|travel)/.test(t)
  );
}

// Four outlets covering the SAME announcement is the main reason the deck felt
// repetitive: URL dedupe cannot catch it, because each outlet has its own URL
// and its own headline wording. So compare stories by their content words and
// collapse near-identical ones, keeping whichever we saw first (the feed list
// is ordered newest-first, so that is the freshest telling of the story).
const STOPWORDS = new Set(
  ("a an the of for to in on at by with from as is are was were be been and or " +
   "new news says say said will would can could may might this that these those " +
   "canada canadian canadas immigration immigrants immigrant update updates").split(" ")
);

export function storyTokens(title) {
  return new Set(
    String(title || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w))
  );
}

// Overlap coefficient (shared / smaller set), NOT Jaccard: outlets rewrite the
// same announcement at different headline lengths, and Jaccard punishes that
// length difference so hard that real duplicates slipped through. Requiring a
// minimum of 4 shared distinctive words stops false merges: two stories on the
// same subject but a DIFFERENT development ("study permit cap cut" vs "study
// permit cap challenged in court") overlap on the subject nouns only, while a
// genuine duplicate also shares the action word. Erring toward keeping both is
// deliberate — a duplicate card costs a scroll, a wrongly-dropped story costs a
// topic, and running short on topics is the problem being solved here.
export function sameStory(aTokens, bTokens, threshold = 0.42, minShared = 4) {
  if (aTokens.size < 4 || bTokens.size < 4) return false;
  let shared = 0;
  for (const t of aTokens) if (bTokens.has(t)) shared++;
  if (shared < minShared) return false;
  return shared / Math.min(aTokens.size, bTokens.size) >= threshold;
}

export function isGoogleNews(link) {
  return /(^|\.)news\.google\.com$/.test(hostOf(link));
}

function isVideo(link) {
  const h = hostOf(link);
  return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(h);
}

// Video descriptions are frequently pure promotion (booking links, socials,
// timestamps). Strip that scaffolding, drop the sentences that are calls to
// action, and measure what real prose is left. Counting promo mentions as a
// ratio was the wrong test: a genuinely substantive description often signs
// off with "book a consultation", and that one phrase should not discard it.
const PROMO_RE =
  /(subscribe|book a|booking|consultation|follow us|link in bio|dm us|whatsapp|instagram|telegram|join our|sign up)/i;

function hasUsableVideoText(snippet) {
  const cleaned = String(snippet || "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*\d{1,2}:\d{2}.*$/gm, " ") // chapter timestamps
    .replace(/[#@]\w+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const prose = cleaned
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => sentence.trim() && !PROMO_RE.test(sentence))
    .join(" ")
    .trim();
  return prose.length >= 140 && prose.split(/\s+/).length >= 25;
}

// Fetch a real article's readable text so scripts/articles are grounded in the
// actual source instead of a thin headline. Short in-memory cache so the fa+en
// script calls (and article gen) don't re-fetch the same URL. Hard timeout;
// failures return "" (caller degrades to the snippet).
const _articleCache = new Map(); // url -> { text, ts }
const ARTICLE_TTL_MS = 10 * 60 * 1000;

// Court decision sites (Lexum) show the decision inside a frame; the page itself is only the
// court's menu, and a card once had its "reasons" made up from that menu. The frame's own view
// holds the whole decision.
const DECISION_HOSTS = /^decisions\.(fct-cf|fca-caf|scc-csc)\.gc\.ca$|^scc-csc\.lexum\.com$/;
function readableUrl(url) {
  try {
    const u = new URL(url);
    if (DECISION_HOSTS.test(u.hostname) && /\/item\/\d+\//.test(u.pathname) && !u.searchParams.has("iframe")) {
      u.searchParams.set("iframe", "true");
      return u.toString();
    }
  } catch (_) {}
  return url;
}

// Whether a page's text says something: a few real sentences, not only menus, buttons and links
// (a page of navigation can be long and still hold no fact to write from).
export function hasSubstance(text, { sentences = 2 } = {}) {
  const found = String(text || "").match(/[^.!?؟。]{40,}?[.!?؟。](?=\s|$)/g) || [];
  return found.filter((x) => x.trim().split(/\s+/).length >= 7).length >= sentences;
}

export async function fetchArticleText(url, { timeoutMs = 8000, maxChars = 4500 } = {}) {
  if (!url) return "";
  url = readableUrl(url);
  // An X post: its own words and the official page it links to, then the clip's transcript if it has one.
  if (/^https?:\/\/(www\.|mobile\.)?(x|twitter)\.com\/[^/]+\/status\/\d+/i.test(url)) {
    const post = await xPostText(url).catch(() => null);
    const out = [];
    if (post && post.text) out.push("[Post]\n" + post.text);
    if (post && post.links[0]) {
      const page = await fetchArticleText(post.links[0], { timeoutMs, maxChars: Math.max(1500, maxChars - 1500) }).catch(() => "");
      if (page) out.push(`[Page the post links to: ${hostOf(post.links[0])}]\n${page}`);
    }
    if (post && post.video && transcriptsEnabled()) {
      const t = await videoTranscript(url, { waitMs: Math.max(timeoutMs, 60000) }).catch(() => "");
      if (t) out.push("[Video transcript]\n" + t);
    }
    return out.join("\n\n").slice(0, maxChars);
  }
  // A video's words are what it says, not its page: the transcript when the service is set up.
  if (transcriptsEnabled() && isVideoUrl(url)) {
    const t = await videoTranscript(url, { waitMs: Math.max(timeoutMs, 60000) }).catch(() => "");
    return t ? ("[Video transcript]\n" + t).slice(0, maxChars) : "";
  }
  // A YouTube watch page is a JavaScript shell — scraping it yields player
  // config and boilerplate, not what the video says. Returning "" makes the
  // caller fall back to the video description from the feed, which is real
  // text. Handing the model page scaffolding would invite invented facts.
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(hostOf(url))) return "";
  // A social post's page is a login wall ("Post Log in Sign up…") and a picture is bytes: neither
  // is text to write from. Without the transcript service the caption is all a post has.
  if (SOCIAL_PAGE_HOST.test(hostOf(url)) || isMediaUrl(url)) return "";
  const cached = _articleCache.get(url);
  // A copy cut shorter than this call wants does not count.
  if (cached && Date.now() - cached.ts < ARTICLE_TTL_MS && (cached.max || 0) >= maxChars) return cached.text.slice(0, maxChars);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SugimotoTopicBot/1.0; +https://sugimotovisa.com)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(timer);
    if (!res.ok) return "";
    // A link that turns out to be a picture, a PDF or a video file: not a page.
    const type = String(res.headers.get("content-type") || "").toLowerCase();
    if (type && !/text\/|xml|json/.test(type)) return "";
    const html = await res.text();
    // Prefer the main/article region to cut nav/footer noise.
    const region =
      (html.match(/<main[\s\S]*?<\/main>/i) || [])[0] ||
      (html.match(/<article[\s\S]*?<\/article>/i) || [])[0] ||
      html;
    const text = region
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
      .replace(/<header[\s\S]*?<\/header>/gi, " ")
      .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#?\w+;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxChars);
    if (!isReadableText(text)) return "";
    _articleCache.set(url, { text, ts: Date.now(), max: maxChars });
    return text;
  } catch (_) {
    return "";
  }
}

// Identity of an ARTICLE: host + path. The original key stripped the path and
// kept only the hostname, so every feed yielded exactly one article per
// website — all the Google News queries together contributed ONE item, which
// is why the deck held at ~2 cards no matter how much news had appeared.
export function articleKey(link) {
  const s = String(link || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    let path = u.pathname;
    // One Instagram post has several addresses (/p/, /reel/, /tv/): the official API names a
    // reel one way and rss.app another, and the same reel once got two cards.
    if (/(^|\.)instagram\.com$/.test(u.hostname)) path = path.replace(/^\/(reels?|tv)\//, "/p/");
    return (u.hostname.replace(/^www\./, "") + path).replace(/\/+$/, "").toLowerCase();
  } catch (_) {
    return s.toLowerCase();
  }
}

// The brand's own blog is fetched as a feed so the engine knows what has
// already been covered — never to suggest our own articles back as topics.
export function isOwnSite(link) {
  return /(^|\.)sugimotovisa\.com$/.test(hostOf(link));
}

// Every usable item from every feed, normalised and filtered for substance,
// with NO seen-filter, cap or story-collapse — the raw material shared by the
// live topic path and the scheduled harvester.
export async function fetchFeedItems({ maxAgeDays = 30, nowMs = Date.now(), feeds: only = null, allVideos = false } = {}) {
  const feeds = only || (await resolvedFeeds());
  const cutoff = nowMs - maxAgeDays * 24 * 3600 * 1000;
  const results = await loadAllFeeds(feeds);

  const byKey = new Map();
  const ownTitles = [];
  const feedStatus = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const feed = feeds[i];
    if (r.status !== "fulfilled") {
      feedStatus.push({ name: feed.name, url: feed.url, ok: false, error: String(r.reason?.message || r.reason) });
      continue;
    }
    const items = r.value.items || [];
    // An X account's feed (rss.app and the like) names the account in its title ("Dikshit Soni,
    // RCIC (@dikshitsoni) / Twitter"); cards say who posted rather than just "X".
    const xName = feed.name === "Social" ? xAccountName(r.value.title) : "";
    // A YouTube feed's title is its channel's name, which the social lane shows on the card.
    const channel = feed.name === "YouTube" ? String(r.value.title || "").trim().slice(0, 60) : "";
    feedStatus.push({ name: xName ? `${xName} · ${platformOf(items[0] && items[0].link)}` : feed.name, url: feed.url, ok: true, count: items.length });
    for (const j of items) {
      const link = String(j.link || j.guid || "").trim();
      const key = articleKey(link);
      if (!key || byKey.has(key)) continue;
      let title = String(j.title || "").trim();
      if (!title) continue;
      // Checked before the age cutoff: something the brand already published
      // stays "covered" however long ago it went up.
      if (isOwnSite(link)) {
        ownTitles.push(title);
        continue;
      }
      const pub = pubMs(j);
      // Keep undated items (some feeds omit dates) but drop clearly-old ones.
      if (pub && pub < cutoff) continue;
      let snippet = cleanSnippet(j);
      const platform = xName ? platformOf(link) : "";
      if (xName) {
        snippet = dropDisclaimers(snippet);
        title = dropDisclaimers(title).replace(/#\S+/g, " ").replace(/@(\w+)/g, "$1").replace(/\s+/g, " ").trim().slice(0, 140);
        // Nothing but the boilerplate and hashtags: not a post worth a card.
        if (title.replace(/[^\p{L}\p{N}]/gu, "").length < 12) continue;
      }
      let sourceName = xName ? `${xName} (${platform})` : hostSource(link, feed.name);
      // A post is a few lines; the page it links to (an IRCC notice, an article, a decision) is the
      // real source, so that is what gets read when the card is written. x.com itself is a login wall.
      const linked = xName ? linkedPage(j) : "";
      const video = xName ? postVideo(j, link) : false;
      const images = xName ? postImages(j) : [];
      // Google News glues the outlet onto the headline ("... - CBC News") and
      // its description is just that headline again. Split the outlet out so
      // cards name the real publisher, and treat the echo as NO snippet, so
      // nothing downstream mistakes a repeated headline for article text.
      if (isGoogleNews(link)) {
        const m = title.match(/^(.*\S)\s+-\s+([^-]{2,60})$/);
        if (m) {
          title = m[1];
          sourceName = m[2].trim();
        }
        const probe = title.slice(0, 40).toLowerCase();
        if (!snippet || snippet.toLowerCase().includes(probe)) snippet = "";
      }
      // Drop content-free advisories (they cause invented topics/scripts).
      if (isContentFree(title, snippet)) continue;
      // A video is the one source we cannot enrich later: fetchArticleText
      // deliberately refuses YouTube pages, so whatever the description holds
      // is ALL the grounding there will ever be. A promo-only or empty
      // description would leave the model with just a title to build on, which
      // is how invented facts get in. Require real substance instead.
      // The social lane reads a video's words from its transcript, so it takes them all (allVideos).
      if (isVideo(link) && !allVideos && !hasUsableVideoText(snippet)) continue;
      // A YouTube video says whose channel it is (the feed's title, or the entry's author), so
      // the card can name it: «YouTube» alone does not tell which channel the video is from.
      const channel = isVideo(link) ? String(j.author || j.creator || r.value.title || "").trim().slice(0, 80) : "";
      byKey.set(key, {
        key,
        source_url: link,
        title,
        snippet,
        source_name: sourceName,
        ...(channel ? { channel } : {}),
        ...(linked ? { resolved_url: linked } : {}),
        // Social posts: their own shortlist cap, and a login wall instead of a page to read.
        ...(platform ? { social: platform.toLowerCase(), author: xName } : {}),
        // What a video post says is its transcript (lib/video-transcript.js), read when a card is made.
        ...(video ? { video: true } : {}),
        ...(images.length ? { images } : {}),
        ...(feed.alert && platform ? { alert: true } : {}),
        ...(channel ? { channel } : {}),
        published: pub ? new Date(pub).toISOString() : "",
        published_ms: pub,
        // From a keyword search over the whole web rather than a dedicated
        // immigration source, so scope has to be checked, not assumed.
        broad: isGoogleNews(link),
      });
    }
  }
  return { items: [...byKey.values()], ownTitles, feedStatus };
}

// Collapse the same story told by different outlets. Callers pass items sorted
// newest-first, so the freshest telling of each story is the one kept.
// Publish dates disambiguate the one case headlines cannot: recurring
// headline patterns. "BC PNP draw targets healthcare workers" and "...targets
// construction workers" are near-identical wording but different draws weeks
// apart, whereas outlets covering one announcement all publish within days.
export function collapseStories(items, limit = Infinity, better = null) {
  const MERGE_WINDOW_MS = 4 * 24 * 3600 * 1000;
  const unique = [];
  const kept = [];
  let collapsed = 0;
  for (const item of items) {
    // Court decisions are titled "<Name> v. Canada (…), 2026 FC …": every such
    // title shares most of its words, so word overlap would merge unrelated
    // cases into one "story". Each decision stands alone, and so does each
    // newsletter item: an issue's items share a date and often a vocabulary
    // ("study permit refusal") while being separate developments.
    const isCase = !!item.newsletter || /\bv\.?\s+canada\b|\bc\.\s+canada\b/i.test(item.title || "");
    const tk = storyTokens(item.title);
    const at = isCase ? -1 : kept.findIndex((prev) => {
      if (item.published_ms && prev.ms && Math.abs(item.published_ms - prev.ms) > MERGE_WINDOW_MS) {
        return false; // too far apart in time to be the same announcement
      }
      return sameStory(tk, prev.tokens);
    });
    if (at >= 0) {
      // Not thrown away: how many outlets and creators carry the same story
      // is the best "this is hot" signal there is.
      collapsed++;
      const u = unique[at];
      u.coverage++;
      if (item.source_name && !u.outlets.includes(item.source_name)) u.outlets.push(item.source_name);
      // The story is shown under its most credible outlet, not whichever copy
      // happened to be newest.
      if (better && better(item, u) > 0) {
        const { coverage, outlets } = u;
        unique[at] = { ...item, coverage, outlets };
      }
      continue;
    }
    if (unique.length >= limit) continue;
    // A court case is never a merge target either (an empty set matches nothing).
    kept.push({ tokens: isCase ? new Set() : tk, ms: item.published_ms });
    // A copy: items can be shared with a cached harvest, which must not
    // accumulate counts across runs.
    unique.push({ ...item, coverage: 1, outlets: item.source_name ? [item.source_name] : [] });
  }
  return { items: unique, collapsed };
}

// Per-feed health check for /api/feeds. Feed failures are swallowed during
// normal ingest (one dead feed must never break a batch), which also means a
// feed can quietly rot for months. This reports each one individually.
export async function checkFeeds({ nowMs = Date.now() } = {}) {
  const feeds = await resolvedFeeds();
  const results = await loadAllFeeds(feeds);
  return feeds.map((f, i) => {
    const r = results[i];
    if (r.status !== "fulfilled") {
      return {
        name: f.name,
        url: f.url,
        from: f.from || "",
        ok: false,
        error: String(r.reason?.message || r.reason),
      };
    }
    const items = r.value.items || [];
    const ages = items
      .map((j) => pubMs(j))
      .filter(Boolean)
      .map((ms) => Math.floor((nowMs - ms) / 86400000));
    return {
      name: f.name,
      url: f.url,
      from: f.from || "",
      // For YouTube this is the channel name, so a mis-resolved link is visible.
      title: r.value.title || "",
      ok: true,
      items: items.length,
      within30d: ages.filter((a) => a <= 30).length,
      newestDays: ages.length ? Math.min(...ages) : null,
    };
  });
}

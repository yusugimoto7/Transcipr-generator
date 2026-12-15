// Recent Instagram posts from the creators in lib/creators.js, as topic
// candidates. Two ways in, used together:
//
// 1. Official Instagram API, "Business Discovery" (free). Our own Instagram
//    business account reads the public posts of other BUSINESS/CREATOR
//    accounts. Needs IG_DISCOVERY_TOKEN: a token from Facebook Login (not the
//    Instagram-Login token the draws poster uses, which cannot do this).
// 2. Apify's Instagram post scraper (paid per post). Reads any public account,
//    including personal ones Business Discovery cannot. Needs APIFY_TOKEN.
//
// Each handle goes through Business Discovery first; whatever it cannot read
// falls through to Apify. Either can be missing — the other still works, and
// with neither this simply returns nothing.
//
// Cost control: Business Discovery is free and refreshed hourly. Apify is
// called at most once per APIFY_MIN_HOURS (default 12) and asked for at most
// APIFY_MAX_POSTS_PER_DAY posts in total (default 60, about $0.10/day at the
// free-tier price), so a busy day cannot run up a bill. State is in memory: a
// restart can trigger one extra Apify run.

import { INSTAGRAM_HANDLES } from "../creators.js";
import { articleKey } from "../news.js";
import { loadSources, sheetList } from "../sources.js";

const GRAPH = "https://graph.facebook.com/v21.0";
// Read again this often (the social lane asks every few minutes; Meta allows 200 calls an hour).
const DISCOVERY_TTL_MS = (Number(process.env.IG_DISCOVERY_MINUTES) || 15) * 60 * 1000;

function cleanHandle(h) {
  return String(h || "").trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/[/?#].*$/, "");
}

function handles() {
  const extra = (process.env.INSTAGRAM_HANDLES || "")
    .split(",")
    .map(cleanHandle)
    .filter(Boolean);
  const sheet = sheetList("instagram");
  const base = sheet ? sheet.map((r) => cleanHandle(r.link || r.name)).filter(Boolean) : INSTAGRAM_HANDLES;
  return [...new Set([...base, ...extra].map((h) => h.toLowerCase()))];
}

// A network error (Dec 15 2026: «fetch failed» on Meta's oEmbed, and the reel stayed unreadable for
// half an hour) is asked once more before it counts.
async function getJson(url, opts = {}, timeoutMs = 15000) {
  const first = await getJsonOnce(url, opts, timeoutMs);
  if (first.status !== 0) return first;
  await new Promise((r) => setTimeout(r, 1500));
  return getJsonOnce(url, opts, timeoutMs);
}
async function getJsonOnce(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && !data.error, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: { error: { message: e.name === "AbortError" ? "timeout" : String(e.message || e) } } };
  } finally {
    clearTimeout(timer);
  }
}

// Every post of the last reads by its code, with its whole caption (an item keeps 900 characters of
// it) and its file: what a post shared by its link is read from (instagramPost below).
const byCode = globalThis.__igPostsByCode || (globalThis.__igPostsByCode = new Map());
function codeOf(url) {
  const m = String(url || "").match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : "";
}

function toItem(handle, { caption, permalink, timestamp, likes, comments, views, media_type, video, media_url }) {
  const text = String(caption || "").replace(/\s+\n/g, "\n").trim();
  if (!text || !permalink) return null;
  const code = codeOf(permalink);
  if (code) {
    const isVideo = !!video || String(media_type || "").toUpperCase() === "VIDEO";
    // a picture post's own picture: a story uses it when it shows a document (lib/story/post-photo.js)
    byCode.set(code, { caption: text, author: handle, video: isVideo, video_url: isVideo && media_url ? String(media_url) : "", image_url: !isVideo && media_url ? String(media_url) : "", at: Date.now() });
    if (byCode.size > 3000) byCode.delete(byCode.keys().next().value);
  }
  // Title from the first line that says something: captions often open with
  // a bare link or a row of hashtags.
  const firstLine =
    text.split("\n").find((l) => l.replace(/https?:\/\/\S+|[#@]\S+/g, "").trim().length > 3) || text;
  const ms = Date.parse(timestamp || "") || 0;
  return {
    key: articleKey(permalink),
    source_url: permalink,
    title: firstLine.replace(/[#@]\S+/g, "").trim().slice(0, 140) || text.slice(0, 140),
    snippet: text.replace(/\s+/g, " ").slice(0, 900),
    source_name: "@" + handle + " · Instagram",
    published: ms ? new Date(ms).toISOString() : "",
    published_ms: ms,
    social: "instagram",
    author: handle,
    // A reel says more than its caption: the lane reads its transcript, from the file Meta names
    // (media_url) when it does, so no paid service is needed for it.
    ...(video || String(media_type || "").toUpperCase() === "VIDEO" ? { video: true, ...(media_url ? { video_url: String(media_url) } : {}) } : {}),
    // Reach signals where the source gives them, for outlier ranking (withOutliers below).
    eng: Number(views) > 0 ? Number(views) : (Number(likes) || 0) + 3 * (Number(comments) || 0),
    lang: /[؀-ۿ]/.test(text) ? "fa" : "en",
  };
}

// ── 1. Business Discovery ─────────────────────────────────────────────────────
// Best is a PAGE token extended in Meta's Access Token Debugger: it does not
// expire. A long-lived USER token also works (we derive the page token from
// it) but dies after 60 days; /api/social says which kind is in use. The token
// itself is never shown anywhere — that page is public.
let identity = null; // { igId, token, pageToken, kind, username }
let kindProbe = "";

async function resolveIdentity() {
  if (identity) return identity;
  const token = process.env.IG_DISCOVERY_TOKEN;
  if (!token) return null;
  // Page token: /me is the Page. `category` exists only on Pages, so asking
  // for it alone is how the token kind is told apart (a user token rejects
  // it). The linked account is asked for separately: one field Meta refuses
  // would otherwise fail the whole request and misreport the kind.
  const kind = await getJson(`${GRAPH}/me?fields=id,name,category&access_token=${encodeURIComponent(token)}`);
  // Kept for /api/social: Meta's answer to "is this a Page?", without the token.
  kindProbe = kind.ok
    ? `/me → ${kind.data.category ? "Page (" + kind.data.category + ")" : "no category (" + (kind.data.name || kind.data.id || "?") + ")"}`
    : `/me → ${(kind.data.error && kind.data.error.message) || "HTTP " + kind.status}`;
  if (kind.ok && kind.data.category) {
    let ig = null;
    for (const f of ["instagram_business_account", "connected_instagram_account"]) {
      const r = await getJson(`${GRAPH}/me?fields=${f}{id,username}&access_token=${encodeURIComponent(token)}`);
      if (r.ok && r.data[f]) {
        ig = r.data[f];
        break;
      }
    }
    if (ig) {
      identity = { igId: process.env.IG_DISCOVERY_USER_ID || ig.id, token, kind: "page", username: ig.username, pageToken: token };
      return identity;
    }
  }
  // User token: find the Page that has our Instagram account linked.
  const pages = await getJson(`${GRAPH}/me/accounts?fields=name,access_token,instagram_business_account{id,username}&limit=50&access_token=${encodeURIComponent(token)}`);
  if (!pages.ok) throw new Error((pages.data.error && pages.data.error.message) || "token rejected");
  const list = (pages.data.data || []).filter((p) => p.instagram_business_account);
  // Several Pages can carry Sugimoto accounts (e.g. a Europe one); read as the
  // main account unless IG_DISCOVERY_ACCOUNT names another.
  const want = (process.env.IG_DISCOVERY_ACCOUNT || "sugimotovisa").toLowerCase();
  const pick =
    list.find((p) => (p.instagram_business_account.username || "").toLowerCase() === want) ||
    list.find((p) => /sugimoto/i.test(p.instagram_business_account.username || p.name)) ||
    list[0];
  if (!pick) throw new Error("no Facebook Page with a linked Instagram business account on this token");
  identity = {
    igId: process.env.IG_DISCOVERY_USER_ID || pick.instagram_business_account.id,
    token: pick.access_token,
    pageToken: pick.access_token,
    kind: "user",
    username: pick.instagram_business_account.username,
  };
  return identity;
}

// How far each post beat its own account's usual (after the instagram-agent-skill swipe file, Oct
// 24 2026): a big account's quiet day says nothing, a small account's 5x post found something. The
// multiple is the post's engagement over the median of that account's recent posts; with fewer
// than four posts there is no usual to compare to.
export function withOutliers(items) {
  const vals = items.map((it) => it.eng || 0).filter((v) => v > 0).sort((a, b) => a - b);
  if (vals.length < 4) return items;
  const mid = vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2;
  if (!mid) return items;
  return items.map((it) => (it.eng ? { ...it, outlier: Math.round((it.eng / mid) * 10) / 10 } : it));
}

async function discover(handle, id) {
  // Twelve posts, so the account's usual is a median worth the name.
  const fields = `business_discovery.username(${handle}){username,media.limit(12){caption,permalink,timestamp,media_type,media_url,like_count,comments_count}}`;
  const r = await getJson(`${GRAPH}/${id.igId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(id.token)}`);
  if (!r.ok) throw new Error((r.data.error && r.data.error.message) || "HTTP " + r.status);
  const media = (r.data.business_discovery && r.data.business_discovery.media && r.data.business_discovery.media.data) || [];
  return withOutliers(media.map((m) => toItem(handle, { ...m, likes: m.like_count, comments: m.comments_count })).filter(Boolean));
}

// ── 2. Apify ──────────────────────────────────────────────────────────────────
const apifyState = { lastRun: 0, day: "", postsToday: 0 };

async function scrape(handlesToRead, maxAgeDays) {
  const token = process.env.APIFY_TOKEN;
  if (!token || !handlesToRead.length) return { items: [], skipped: !token ? "APIFY_TOKEN not set" : "" };
  const minHours = Number(process.env.APIFY_MIN_HOURS || 12);
  const dayBudget = Number(process.env.APIFY_MAX_POSTS_PER_DAY || 60);
  const today = new Date().toISOString().slice(0, 10);
  if (apifyState.day !== today) Object.assign(apifyState, { day: today, postsToday: 0 });
  if (Date.now() - apifyState.lastRun < minHours * 3600000) return { items: [], skipped: `ran less than ${minHours}h ago` };
  const left = dayBudget - apifyState.postsToday;
  if (left <= 0) return { items: [], skipped: "daily post budget used" };
  const perHandle = Math.max(1, Math.min(5, Math.floor(left / handlesToRead.length)));
  const since = new Date(Date.now() - maxAgeDays * 86400000).toISOString().slice(0, 10);

  apifyState.lastRun = Date.now();
  const r = await getJson(
    `https://api.apify.com/v2/acts/apify~instagram-post-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=240`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: handlesToRead,
        resultsLimit: perHandle,
        onlyPostsNewerThan: since,
        skipPinnedPosts: true,
        dataDetailLevel: "basicData",
      }),
    },
    260000
  );
  if (!r.ok) throw new Error((r.data.error && (r.data.error.message || r.data.error.type)) || "Apify HTTP " + r.status);
  const rows = Array.isArray(r.data) ? r.data : [];
  apifyState.postsToday += rows.length;
  const items = rows
    .map((p) =>
      toItem(String(p.ownerUsername || p.username || "").toLowerCase() || "instagram", {
        caption: p.caption,
        permalink: p.url || (p.shortCode ? `https://www.instagram.com/p/${p.shortCode}/` : ""),
        timestamp: p.timestamp,
        likes: p.likesCount,
        comments: p.commentsCount,
        views: p.videoViewCount || p.videoPlayCount,
        video: !!(p.videoUrl || p.videoViewCount || p.videoPlayCount || p.type === "Video"),
      })
    )
    .filter(Boolean);
  return { items, skipped: "" };
}

// ── combined, cached ─────────────────────────────────────────────────────────
const cache = { at: 0, byHandle: new Map(), status: null, inflight: null };

async function refresh(maxAgeDays) {
  await loadSources();
  const all = handles();
  const status = { handles: {}, discovery: "", apify: "", account: "" };
  const unreadable = [];

  let id = null;
  try {
    id = await resolveIdentity();
    status.discovery = id ? `ok (reading as @${id.username})` : "IG_DISCOVERY_TOKEN not set";
    status.account = id ? (id.kind === "page" ? "Page token (does not expire)" : "user token (expires after 60 days; a Page token is better)") : "";
    if (id && id.kind !== "page" && kindProbe) status.account += " — " + kindProbe;
  } catch (e) {
    status.discovery = "token problem: " + String(e.message || e);
  }

  if (id) {
    await Promise.all(
      all.map(async (h) => {
        try {
          const items = await discover(h, id);
          cache.byHandle.set(h, items);
          status.handles[h] = { via: "official API", posts: items.length };
        } catch (e) {
          unreadable.push(h);
          const msg = String(e.message || e);
          status.handles[h] = {
            via: "official API",
            error: (/\(#10\)/.test(msg)
              ? "token is missing a permission (needs instagram_manage_insights and ads_read too) — "
              : "") + msg.slice(0, 160),
          };
        }
      })
    );
  } else {
    unreadable.push(...all);
  }

  try {
    const { items, skipped } = await scrape(unreadable, maxAgeDays);
    status.apify = skipped || `ok (${items.length} posts)`;
    const got = new Map();
    for (const it of items) got.set(it.author, [...(got.get(it.author) || []), it]);
    for (const h of unreadable) {
      if (got.has(h)) {
        cache.byHandle.set(h, withOutliers(got.get(h)));
        status.handles[h] = { via: "Apify", posts: got.get(h).length };
      } else if (!skipped) {
        status.handles[h] = { ...(status.handles[h] || {}), via: "Apify", posts: 0 };
      }
    }
  } catch (e) {
    status.apify = "error: " + String(e.message || e).slice(0, 200);
  }

  cache.at = Date.now();
  cache.status = status;
  // One line when it changes: how many of the videos Meta names a file for decides whether their
  // transcripts are free (the file) or cost the paid service.
  const all_ = [...cache.byHandle.values()].flat();
  const videos = all_.filter((i) => i.video);
  const line = `${cache.byHandle.size} accounts, ${all_.length} posts, ${videos.length} videos, ${videos.filter((i) => i.video_url).length} with a file`;
  if (line !== cache.lastLine) console.log("[instagram] official API and scraper: " + line + (unreadable.length ? `; not read by the API: ${unreadable.join(", ")}` : ""));
  cache.lastLine = line;
}

// Posts from the last `maxAgeDays`, newest first, plus a status report. Never
// throws and never waits long: if a refresh is due it runs in the background
// and this returns what is already known (empty on the very first call).
export async function getInstagramItems({ maxAgeDays = 30, wait = false, waitMs = 0 } = {}) {
  if (!process.env.IG_DISCOVERY_TOKEN && !process.env.APIFY_TOKEN) {
    return { items: [], status: { discovery: "IG_DISCOVERY_TOKEN not set", apify: "APIFY_TOKEN not set", handles: {} } };
  }
  if (Date.now() - cache.at > DISCOVERY_TTL_MS && !cache.inflight) {
    cache.inflight = refresh(maxAgeDays).finally(() => (cache.inflight = null));
  }
  if (wait && cache.inflight) await cache.inflight;
  // A short wait lets the official API's answers (seconds) land; each handle's
  // posts are stored as soon as they arrive, so this never waits on Apify.
  else if (waitMs && cache.inflight) await Promise.race([cache.inflight, new Promise((r) => setTimeout(r, waitMs))]);
  const cutoff = Date.now() - maxAgeDays * 86400000;
  const items = [...cache.byHandle.values()]
    .flat()
    .filter((it) => !it.published_ms || it.published_ms >= cutoff)
    .sort((a, b) => (b.published_ms || 0) - (a.published_ms || 0));
  return { items, status: cache.status || { pending: true, handles: {} } };
}

export function instagramHandles() {
  return handles();
}

// A post of a followed creator by its link, from the last read of the official API (the post's
// address is matched by its code, since /p/ and /reel/ name the same post): { caption, author, video,
// video_url }, or null when it is not a followed creator's recent post. Free: no paid service is
// asked (Hamed, Nov 10 2026: a reel of a followed lawyer shared from the phone failed because the
// caption was only asked of Supadata, which had no credits left).
export async function instagramPost(postUrl) {
  const code = codeOf(postUrl);
  if (!code) return null;
  const hit = byCode.get(code);
  if (hit || !process.env.IG_DISCOVERY_TOKEN) return hit || null;
  // Not in the last read: read again if that read is stale, else the post is simply not covered.
  if (Date.now() - cache.at > DISCOVERY_TTL_MS) {
    if (!cache.inflight) cache.inflight = refresh(30).finally(() => (cache.inflight = null));
    await cache.inflight;
  }
  return byCode.get(code) || null;
}

// A post of ANY public business or creator account, by its link (Hamed, Nov 30 2026: a reel shared
// from the phone failed with «nothing public could be read» once Supadata ran out, since only the
// followed creators were read without it). Both steps are Meta's official API, nothing scraped:
//   1. who posted it: the link's oEmbed embed HTML names the account («… (@handle)»; Meta dropped
//      author_name from the answer in 2025 but the embed still carries the name);
//   2. that account's recent posts through business discovery, as for the followed creators, which
//      gives the whole caption and the reel's file (media_url) to transcribe for free.
// Null when the account is personal (business discovery reads only business and creator accounts),
// the post is older than the last 50, or the token may not use oEmbed. `handle` skips step 1.
const anyMiss = globalThis.__igAnyMiss || (globalThis.__igAnyMiss = new Map()); // code -> when it failed
export async function instagramAnyPost(postUrl, { handle = "" } = {}) {
  const followed = await instagramPost(postUrl).catch(() => null);
  if (followed) return followed;
  const code = codeOf(postUrl);
  if (!code) return null;
  if (Date.now() - (anyMiss.get(code) || 0) < 30 * 60000) return null;
  const id = process.env.IG_DISCOVERY_TOKEN ? await resolveIdentity().catch(() => null) : null;
  if (!id) return instagramEmbedPost(code).catch(() => null);
  let who = String(handle || "").replace(/^@/, "").toLowerCase();
  let o0 = null;
  if (!who) {
    const o = (o0 = await getJson(`${GRAPH}/instagram_oembed?url=${encodeURIComponent("https://www.instagram.com/p/" + code + "/")}&omitscript=true&access_token=${encodeURIComponent(id.token)}`));
    const html = String((o.data && o.data.html) || "");
    who = ((html.match(/\(@([A-Za-z0-9_.]{1,30})\)/) || html.match(/instagram\.com\/([A-Za-z0-9_.]{1,30})\/?\?utm_source=ig_embed/) || [])[1] || "").toLowerCase();
    if (!who) console.log("[instagram] no account named for", code, o.ok ? "(embed without a name)" : (o.data.error && o.data.error.message) || "HTTP " + o.status);
  }
  let netError = !who && !!(o0 && o0.status === 0);
  if (who && who !== "p" && who !== "reel") {
    const fields = `business_discovery.username(${who}){username,media.limit(50){caption,permalink,timestamp,media_type,media_url}}`;
    const r = await getJson(`${GRAPH}/${id.igId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(id.token)}`);
    if (r.ok) {
      const media = (r.data.business_discovery && r.data.business_discovery.media && r.data.business_discovery.media.data) || [];
      for (const m of media) toItem(who, m);
    } else {
      console.log("[instagram] could not read @" + who + ":", (r.data.error && r.data.error.message) || "HTTP " + r.status);
      if (r.status === 0) netError = true;
    }
  }
  const hit = byCode.get(code) || null;
  if (hit) return hit;
  // Meta's API could not give it (a personal account, an older post, a network error): Instagram's own
  // public embed of the post, the page it makes for other sites to show it, carries its caption,
  // account and file (Dec 15 2026: shared reels of @parimmigration.ca failed with «nothing public
  // could be read» while Supadata had no credits).
  const emb = await instagramEmbedPost(code).catch(() => null);
  if (emb) return emb;
  // a real miss is remembered for half an hour; a network error is not
  if (!netError) anyMiss.set(code, Date.now());
  return null;
}

// Instagram's official embed of one post (instagram.com/p/<code>/embed/captioned/, what other sites put
// in an iframe; no login, asked under the app's own name). Its JSON gives the whole caption, the
// account and, for a video, the file's address: { caption, author, video, video_url } or null.
const embedCache = globalThis.__igEmbed || (globalThis.__igEmbed = new Map());
export async function instagramEmbedPost(codeOrUrl) {
  const code = /^[A-Za-z0-9_-]{5,}$/.test(String(codeOrUrl)) ? String(codeOrUrl) : codeOf(codeOrUrl);
  if (!code) return null;
  const hit = embedCache.get(code);
  if (hit && Date.now() - hit.at < 20 * 60000) return hit.post;
  let html = "";
  for (let i = 0; i < 2 && !html; i++) {
    const res = await fetch(`https://www.instagram.com/p/${code}/embed/captioned/`, {
      headers: { "User-Agent": "SugimotoTopicBot/1.0 (+https://sugimoto-topic-engine.onrender.com)", Accept: "text/html" },
      signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (res && res.ok) html = await res.text().catch(() => "");
    else if (res && res.status === 404) break;
  }
  const m = html.match(/"contextJSON":("(?:[^"\\]|\\.)*")/);
  let media = null;
  try {
    media = m ? ((JSON.parse(JSON.parse(m[1])).gql_data || {}).shortcode_media || null) : null;
  } catch (_) {
    media = null;
  }
  if (!media) {
    console.log("[instagram] embed gave nothing for", code, html ? "(no post data)" : "(not answered)");
    return null;
  }
  const caption = String((((media.edge_media_to_caption || {}).edges || [])[0] || { node: {} }).node.text || "").trim();
  const author = String((media.owner && media.owner.username) || "").trim();
  const video_url = media.is_video && /^https:\/\//.test(String(media.video_url || "")) ? String(media.video_url) : "";
  if (!caption && !video_url) return null;
  const post = { caption, author, video: !!media.is_video, video_url, embed: true };
  embedCache.set(code, { post, at: Date.now() });
  if (embedCache.size > 200) embedCache.delete(embedCache.keys().next().value);
  console.log(`[instagram] embed read @${author || "?"} ${code}: ${caption.length} characters, ${video_url ? "a file" : "no file"}`);
  return post;
}

// The video file of such a post, "" when it is not a video, Meta's API cannot read its account, or
// Meta names no file for it.
export async function instagramVideoUrl(postUrl) {
  const p = await instagramAnyPost(postUrl);
  return (p && p.video_url) || "";
}

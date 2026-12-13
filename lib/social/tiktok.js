// A TikTok post's caption, account and video file without the paid transcript service (Hamed, Dec 13
// 2026: a TikTok shared from the phone failed because Supadata had no credits left, and he asked for a
// free way). TikTok gives none of its own: its public oEmbed stopped naming the caption and the account
// (Nov 2026; it now returns only the player), and its embed refuses servers. tikwm.com is a free public
// reader for TikTok links that hands back the caption, the account and the video's mp4 on TikTok's own
// file servers; the file is then transcribed like any other (Groq's Whisper, free). Nothing is sent to it
// but the post's public link. It allows about one request a second, so calls are spaced out here, and a
// post is kept for 20 minutes because the file's address it gives expires.

const API = "https://www.tikwm.com/api/";
const KEEP_MS = 20 * 60000;
const cache = new Map();
let chain = Promise.resolve();
let last = 0;

export function isTikTok(url) {
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, "");
    return h === "tiktok.com" || h.endsWith(".tiktok.com");
  } catch (_) {
    return false;
  }
}

// vt.tiktok.com / vm.tiktok.com share links only redirect to the post: its address is read from the
// redirect itself, the page is never fetched.
async function expand(url) {
  if (!/^https?:\/\/(vt|vm)\.tiktok\.com\//i.test(url) && !/tiktok\.com\/t\//i.test(url)) return url;
  for (let i = 0, u = url; i < 4; i++) {
    const res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(10000) }).catch(() => null);
    const loc = res && res.headers.get("location");
    if (!loc) return u;
    u = new URL(loc, u).toString();
    if (/tiktok\.com\/@[^/]+\/(video|photo)\/\d+/.test(u)) return u.split("?")[0];
  }
  return url;
}

function spaced(fn) {
  const run = chain.then(async () => {
    const wait = last + 1200 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      last = Date.now();
    }
  });
  chain = run.catch(() => {});
  return run;
}

// { caption, author, video_url, duration, cover } or null when the post cannot be read (private,
// removed, a photo post with no video, or the reader is down). Throws only with a reason worth showing.
export async function tiktokPost(url) {
  if (!isTikTok(url)) return null;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.post;
  const link = await expand(url);
  const d = await spaced(async () => {
    const res = await fetch(API + "?hd=0&url=" + encodeURIComponent(link), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("the free TikTok reader answered " + res.status);
    return res.json();
  });
  if (!d || d.code !== 0 || !d.data) {
    const msg = String((d && d.msg) || "");
    console.log("[tiktok] not read:", link, msg.slice(0, 120));
    if (/limit/i.test(msg)) throw new Error("the free TikTok reader is busy; try again in a minute");
    return null;
  }
  const v = d.data;
  const a = v.author || {};
  const post = {
    caption: String(v.title || "").trim(),
    author: String(a.unique_id || a.nickname || "").trim(),
    video_url: /^https:\/\//.test(String(v.play || "")) ? String(v.play) : "",
    duration: Number(v.duration) || 0,
    cover: String(v.cover || ""),
  };
  cache.set(url, { post, at: Date.now() });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  console.log(`[tiktok] read @${post.author || "?"}: ${post.caption.length} characters, ${post.video_url ? "a file" : "no file"}`);
  return post;
}

export async function tiktokVideoUrl(url) {
  const p = await tiktokPost(url);
  return (p && p.video_url) || "";
}

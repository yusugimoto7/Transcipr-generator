// TikTok: video upload through the Content Posting API (direct post). Connected from the calendar
// with the admin's TikTok sign-in (TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET of a TikTok developer
// app with video.publish). Until TikTok has audited that app, only SELF_ONLY posts to a private
// account are accepted: TikTok's rule, not this app's.

import { execFile } from "child_process";
import { downloadMedia, readChunk } from "../media";
import { loadConnection, saveConnection } from "../connections";

const API = "https://open.tiktokapis.com/v2";
const CHUNK = 10 * 1024 * 1024;

export async function status() {
  if (!process.env.TIKTOK_CLIENT_KEY || !process.env.TIKTOK_CLIENT_SECRET) return { connected: false, detail: "set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET, then connect" };
  const c = await loadConnection("tiktok");
  return c ? { connected: true, detail: `connected as ${c._label || "TikTok account"}`, connect: true } : { connected: false, detail: "not connected yet", connect: true };
}

export function authUrl(redirect, state) {
  return "https://www.tiktok.com/v2/auth/authorize/?" + new URLSearchParams({
    client_key: process.env.TIKTOK_CLIENT_KEY, scope: "user.info.basic,video.publish", response_type: "code", redirect_uri: redirect, state,
  });
}

async function token(params) {
  const res = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET, ...params }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw new Error("TikTok sign-in: " + (d.error_description || d.error || res.status));
  return { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (d.expires_in - 120) * 1000, open_id: d.open_id };
}

export async function finishConnect(code, redirect) {
  const t = await token({ code, grant_type: "authorization_code", redirect_uri: redirect });
  const me = await fetch(`${API}/user/info/?fields=display_name`, { headers: { Authorization: "Bearer " + t.access_token } }).then((r) => r.json()).catch(() => ({}));
  await saveConnection("tiktok", t, (me.data && me.data.user && me.data.user.display_name) || "TikTok account");
}

async function access() {
  let c = await loadConnection("tiktok");
  if (!c) throw new Error("TikTok is not connected");
  if (Date.now() > c.expires_at) {
    c = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token });
    await saveConnection("tiktok", c);
  }
  return c.access_token;
}

async function call(tok, path, body) {
  const res = await fetch(API + path, { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(body || {}) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || (d.error && d.error.code && d.error.code !== "ok")) throw new Error(`TikTok ${res.status}${d.error && d.error.code ? " " + d.error.code : ""}: ${(d.error && d.error.message) || ""}`);
  return d.data || {};
}

// What TikTok says about the connected account right now: its name and picture, who may see its posts,
// which interactions it has turned off and the longest video it may post. TikTok's content sharing
// guidelines ask for this to be read whenever the post's TikTok settings are shown, and the post's
// choices are made from it (Dec 28 2026, for the Content Posting API review).
export async function creatorInfo() {
  const tok = await access();
  const d = await call(tok, "/post/publish/creator_info/query/");
  return {
    nickname: d.creator_nickname || "",
    username: d.creator_username || "",
    avatar: d.creator_avatar_url || "",
    privacy: d.privacy_level_options || [],
    comment_disabled: !!d.comment_disabled,
    duet_disabled: !!d.duet_disabled,
    stitch_disabled: !!d.stitch_disabled,
    max_seconds: Number(d.max_video_post_duration_sec) || 0,
  };
}

function seconds(file) {
  return new Promise((resolve) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 30000 }, (err, out) => resolve(err ? 0 : Number(String(out).trim()) || 0));
  });
}

// The post's own TikTok settings, chosen by a person in the composer (never a default): who sees it,
// which interactions are allowed, and the commercial content disclosure.
export async function publish({ caption, media, channel = {} }) {
  if (media.kind !== "video") throw new Error("TikTok needs a video");
  const tok = await access();
  const creator = await call(tok, "/post/publish/creator_info/query/");
  const levels = creator.privacy_level_options || [];
  const privacy = channel.privacy;
  if (!privacy) throw new Error("choose who can see this post in the post's TikTok tab, then approve it again");
  if (!levels.includes(privacy)) throw new Error(`this TikTok account cannot post with «${privacy}» now (it offers ${levels.join(", ") || "nothing"}); choose again in the post's TikTok tab`);
  if (channel.commercial && !channel.brand_organic && !channel.brand_content) throw new Error("the commercial content disclosure is on but neither «Your brand» nor «Branded content» is chosen");
  if (channel.commercial && channel.brand_content && privacy === "SELF_ONLY") throw new Error("branded content cannot be private on TikTok");
  const m = await downloadMedia(media.url);
  try {
    const max = Number(creator.max_video_post_duration_sec) || 0;
    const len = max ? await seconds(m.file) : 0;
    if (max && len > max) throw new Error(`the video is ${Math.round(len)} s; this TikTok account can post at most ${max} s`);
    const chunk = m.size <= 64 * 1024 * 1024 ? m.size : CHUNK;
    const count = Math.floor(m.size / chunk) || 1;
    const init = await call(tok, "/post/publish/video/init/", {
      post_info: {
        title: String(caption || "").slice(0, 2200),
        privacy_level: privacy,
        disable_comment: !channel.allow_comment || !!creator.comment_disabled,
        disable_duet: !channel.allow_duet || !!creator.duet_disabled,
        disable_stitch: !channel.allow_stitch || !!creator.stitch_disabled,
        brand_content_toggle: !!(channel.commercial && channel.brand_content),
        brand_organic_toggle: !!(channel.commercial && channel.brand_organic),
      },
      source_info: { source: "FILE_UPLOAD", video_size: m.size, chunk_size: chunk, total_chunk_count: count },
    });
    for (let i = 0; i < count; i++) {
      const start = i * chunk;
      const end = i === count - 1 ? m.size - 1 : start + chunk - 1; // the last chunk takes the remainder
      const res = await fetch(init.upload_url, {
        method: "PUT",
        headers: { "Content-Type": m.mime, "Content-Range": `bytes ${start}-${end}/${m.size}` },
        body: readChunk(m.file, start, end - start + 1),
      });
      if (!res.ok) throw new Error("TikTok upload " + res.status);
    }
    for (let n = 0; n < 60; n++) {
      const s = await call(tok, "/post/publish/status/fetch/", { publish_id: init.publish_id });
      if (s.status === "PUBLISH_COMPLETE") {
        const id = (s.publicaly_available_post_id || [])[0] || init.publish_id;
        return { id: String(id), url: "", note: privacy === "PUBLIC_TO_EVERYONE" ? "" : "posted as " + privacy };
      }
      if (s.status === "FAILED") throw new Error("TikTok rejected the video: " + (s.fail_reason || ""));
      await new Promise((r) => setTimeout(r, 10000));
    }
    return { id: init.publish_id, url: "", note: "TikTok is still processing; check the app" };
  } finally {
    m.cleanup();
  }
}

// YouTube: video upload (resumable) with the YouTube Data API, connected from Settings → Connections
// with the admin's Google sign-in (YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET of a Google Cloud OAuth
// client, redirect URI <app>/api/calendar/connect/youtube/callback). Vertical videos under three
// minutes become Shorts. Until Google audits the project, uploads stay private: Google's rule.

import fs from "fs";
import { downloadMedia } from "../media";
import { loadConnection, saveConnection } from "../connections";

// The real state, asked of Google at most every ten minutes: a refresh token Google has ended
// (access removed, the password changed, or the app left in "Testing", where Google ends every
// sign-in after seven days) shows as cut off here, not on the first post that fails.
let checked = null;

export async function status() {
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) return { connected: false, keys: false, state: "nokeys", detail: "set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET, then connect" };
  const c = await loadConnection("youtube");
  const base = { keys: true, connect: true };
  if (!c) return { ...base, connected: false, state: "missing", detail: "not connected yet" };
  const info = { channel: c._label || "YouTube channel", handle: c.handle || "", since: c.since || 0 };
  if (!checked || checked.sha !== c._sha || Date.now() - checked.at > 10 * 60000) {
    let st = { state: "ok", error: "" };
    try {
      const { access_token } = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token });
      const r = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: "Bearer " + access_token }, signal: AbortSignal.timeout(15000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) st = { state: "error", error: (d.error && d.error.message) || "YouTube " + r.status };
      else if (!(d.items && d.items[0])) st = { state: "nochannel", error: "this Google account has no YouTube channel" };
    } catch (e) {
      const m = String(e.message || e);
      st = /invalid_grant|expired|revoked/i.test(m) ? { state: "refused", error: m } : { state: "error", error: m };
    }
    checked = { sha: c._sha, at: Date.now(), ...st };
  }
  const ok = checked.state === "ok" || checked.state === "error"; // a passing network error is not a cut
  return {
    ...base, ...info, connected: ok, state: checked.state, error: checked.error,
    detail: ok ? `connected to ${info.channel}` : checked.state === "refused" ? "Google ended the sign-in; connect again" : checked.error,
  };
}

export function authUrl(redirect, state) {
  return "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: process.env.YOUTUBE_CLIENT_ID, redirect_uri: redirect, response_type: "code", access_type: "offline", state,
    // The account chooser every time (Hamed, Dec 27 2026: the browser's signed-in team account came
    // up, while the channel is under another Google account), and consent so a refresh token is sent.
    prompt: "select_account consent",
    scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
  });
}

async function token(params) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.YOUTUBE_CLIENT_ID, client_secret: process.env.YOUTUBE_CLIENT_SECRET, ...params }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Google sign-in: " + (d.error_description || d.error || res.status));
  return d;
}

export async function finishConnect(code, redirect) {
  const t = await token({ code, grant_type: "authorization_code", redirect_uri: redirect });
  if (!t.refresh_token) throw new Error("Google did not return a refresh token; remove the app's access in your Google account and connect again");
  const ch = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: "Bearer " + t.access_token } }).then((r) => r.json()).catch(() => ({}));
  const it = ch.items && ch.items[0];
  if (!it) throw new Error("this Google account has no YouTube channel; sign in with the account that owns the channel (or choose the channel's brand account on Google's page)");
  await saveConnection("youtube", { refresh_token: t.refresh_token, channel_id: it.id, handle: it.snippet.customUrl || "", since: Date.now() }, it.snippet.title || "YouTube channel");
  checked = null;
}

// The caption's hashtags as the video's tags (YouTube takes them without "#", 500 characters in all).
function tagsOf(caption) {
  const out = [];
  let len = 0;
  for (const m of String(caption || "").matchAll(/#([\p{L}\p{N}_\u200c]+)/gu)) {
    const t = m[1].replace(/_/g, " ").trim();
    if (!t || out.includes(t) || len + t.length + 1 > 500) continue;
    out.push(t);
    len += t.length + 1;
  }
  return out;
}

export async function publish({ caption, title, media, privacy }) {
  if (media.kind !== "video") throw new Error("YouTube needs a video");
  const c = await loadConnection("youtube");
  if (!c) throw new Error("YouTube is not connected");
  const { access_token } = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token });
  const m = await downloadMedia(media.url);
  try {
    const start = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(m.size), "X-Upload-Content-Type": m.mime },
      body: JSON.stringify({
        snippet: { title: String(title || caption || "Video").slice(0, 100), description: String(caption || "").slice(0, 5000), tags: tagsOf(caption), categoryId: "27" },
        status: { privacyStatus: ["private", "unlisted", "public"].includes(privacy) ? privacy : "private", selfDeclaredMadeForKids: false },
      }),
    });
    if (!start.ok) throw new Error("YouTube " + start.status + ": " + (await start.text()).slice(0, 300));
    const up = await fetch(start.headers.get("location"), {
      method: "PUT",
      headers: { "Content-Type": m.mime, "Content-Length": String(m.size) },
      body: fs.createReadStream(m.file),
      duplex: "half",
    });
    const d = await up.json().catch(() => ({}));
    if (!up.ok) throw new Error("YouTube upload " + up.status + ": " + JSON.stringify(d.error || d).slice(0, 300));
    const asked = ["private", "unlisted", "public"].includes(privacy) ? privacy : "private";
    const got = (d.status && d.status.privacyStatus) || asked;
    return { id: d.id, url: `https://youtu.be/${d.id}`, note: got !== asked ? `uploaded as ${got} (asked for ${asked}: Google keeps uploads private until the project is audited)` : got !== "public" ? "uploaded as " + got : "" };
  } finally {
    m.cleanup();
  }
}

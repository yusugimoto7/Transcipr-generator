// YouTube: video upload (resumable) with the YouTube Data API, connected from Settings → Connections
// with the admin's Google sign-in (YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET of a Google Cloud OAuth
// client, redirect URI <app>/api/calendar/connect/youtube/callback). Vertical videos under three
// minutes become Shorts. Until Google audits the project, uploads stay private: Google's rule.

import fs from "fs";
import { downloadMedia } from "../media";
import { loadConnection, saveConnection, removeConnection } from "../connections";
import { tagsOf, ytTitle, ytDescription } from "../ytmeta";

// The real state, asked of Google at most every ten minutes: a refresh token Google has ended
// (access removed, the password changed, or the app left in "Testing", where Google ends every
// sign-in after seven days) shows as cut off here, not on the first post that fails.
let checked = null;
let access = { token: "", until: 0 }; // see accessToken

// The channel's name and handle are YouTube data kept on our side, so they are read again from
// YouTube at least daily while the app is used (and by the keep-awake call otherwise), and deleted
// when they could not be read again for 30 days (YouTube API compliance, Dec 29 2026).
const INFO_DAY = 86400000;
const INFO_MAX = 30 * INFO_DAY;

// Google ended the grant: nothing of it is kept (the same as Disconnect, without the revoke call,
// which Google would refuse for a token it already ended).
async function forget(why) {
  access = { token: "", until: 0 };
  console.log("[youtube] the grant is gone, deleting the connection:", why);
  await removeConnection("youtube").catch((e) => console.log("[youtube] could not delete the connection:", String(e.message || e)));
  checked = null;
}
const revokedGrant = (m) => /invalid_grant|token has been expired or revoked|revoked/i.test(String(m || ""));

// Ask Google about the saved grant and the channel, and keep the channel's name and handle current.
async function check(c) {
  let st = { state: "ok", error: "" };
  try {
    const { access_token } = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token });
    const r = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: "Bearer " + access_token }, signal: AbortSignal.timeout(15000) });
    const d = await r.json().catch(() => ({}));
    const it = d.items && d.items[0];
    if (!r.ok) st = { state: "error", error: (d.error && d.error.message) || "YouTube " + r.status };
    else if (!it) st = { state: "nochannel", error: "this Google account has no YouTube channel" };
    else {
      const name = it.snippet.title || "YouTube channel";
      const handle = it.snippet.customUrl || "";
      if (name !== c._label || handle !== (c.handle || "") || it.id !== c.channel_id || Date.now() - (c.info_at || 0) > INFO_DAY) {
        await saveConnection("youtube", { ...c, channel_id: it.id, handle, info_at: Date.now() }, name);
        c = { ...c, _label: name, handle, info_at: Date.now() };
      }
    }
  } catch (e) {
    const m = String(e.message || e);
    if (revokedGrant(m)) {
      await forget(m);
      return { state: "missing", error: "", gone: true };
    }
    st = { state: "error", error: m };
  }
  // name and handle that could not be read again for 30 days are not kept
  if (st.state !== "ok" && (c._label || c.handle) && Date.now() - (c.info_at || c.since || 0) > INFO_MAX) {
    await saveConnection("youtube", { ...c, handle: "" }, "").catch(() => {});
  }
  return st;
}

export async function status() {
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) return { connected: false, keys: false, state: "nokeys", detail: "set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET, then connect" };
  let c = await loadConnection("youtube");
  const base = { keys: true, connect: true };
  if (!c) return { ...base, connected: false, state: "missing", detail: "not connected yet" };
  if (!checked || checked.sha !== c._sha || Date.now() - checked.at > 10 * 60000) {
    const st = await check(c);
    if (st.gone) return { ...base, connected: false, state: "missing", detail: "Google ended the sign-in; it was removed here. Connect again" };
    c = (await loadConnection("youtube")) || c;
    checked = { sha: c._sha, at: Date.now(), ...st };
  }
  const info = { channel: c._label || "YouTube channel", handle: c.handle || "", since: c.since || 0 };
  const ok = checked.state === "ok" || checked.state === "error"; // a passing network error is not a cut
  return {
    ...base, ...info, connected: ok, state: checked.state, error: checked.error,
    detail: ok ? `connected to ${info.channel}` : checked.state === "refused" ? "Google ended the sign-in; connect again" : checked.error,
  };
}

// A short-lived access token of the connected channel, for reading public YouTube data through the
// API (lib/news.js resolves a followed channel's @handle with it); "" when none is connected.
export async function accessToken() {
  if (access.token && Date.now() < access.until) return access.token;
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) return "";
  const c = await loadConnection("youtube").catch(() => null);
  if (!c || !c.refresh_token) return "";
  const t = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token }).catch(() => null);
  if (!t || !t.access_token) return "";
  access = { token: t.access_token, until: Date.now() + Math.max(60, (t.expires_in || 3600) - 300) * 1000 };
  return access.token;
}

// From the keep-awake call: the channel's name and handle read again weekly even when nobody opens
// Settings or the calendar, so what is kept is never older than the 30 days YouTube allows.
export async function refreshInfo() {
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) return;
  const c = await loadConnection("youtube");
  if (!c || Date.now() - (c.info_at || 0) < 7 * INFO_DAY) return;
  const st = await check(c);
  checked = null;
  if (!st.gone) console.log("[youtube] channel name read again:", st.state, st.error || "");
}

// Settings → Connections → YouTube → Disconnect: the grant is revoked at Google and the saved token,
// channel name and handle are deleted here.
export async function disconnect() {
  const c = await loadConnection("youtube");
  let revoked = false, note = "";
  if (c && c.refresh_token) {
    try {
      const r = await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: c.refresh_token }),
      });
      revoked = r.ok;
      // a token Google already ended answers 400 invalid_token: it is revoked either way
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        if (/invalid_token|invalid_grant/i.test(d.error || "")) revoked = true;
        else note = "Google answered " + r.status + (d.error ? " " + d.error : "");
      }
    } catch (e) {
      note = String(e.message || e);
    }
  }
  await removeConnection("youtube");
  checked = null;
  access = { token: "", until: 0 };
  return { revoked, removed: true, note };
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
  await saveConnection("youtube", { refresh_token: t.refresh_token, channel_id: it.id, handle: it.snippet.customUrl || "", since: Date.now(), info_at: Date.now() }, it.snippet.title || "YouTube channel");
  checked = null;
}

export async function publish({ caption, title, media, privacy, channel = {} }) {
  if (media.kind !== "video") throw new Error("YouTube needs a video");
  const c = await loadConnection("youtube");
  if (!c) throw new Error("YouTube is not connected");
  let access_token;
  try {
    ({ access_token } = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token }));
  } catch (e) {
    if (revokedGrant(e.message)) {
      await forget(e.message);
      throw new Error("Google ended the YouTube sign-in, so it was removed; connect the channel again in Settings → Connections");
    }
    throw e;
  }
  const m = await downloadMedia(media.url);
  try {
    const start = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(m.size), "X-Upload-Content-Type": m.mime },
      body: JSON.stringify({
        snippet: { title: ytTitle(title, caption), description: ytDescription(caption), tags: tagsOf(caption), categoryId: "27" },
        // made for kids as the person declared it in the composer; a post approved before that choice
        // existed goes out as not made for kids, as every upload did until then
        status: { privacyStatus: ["private", "unlisted", "public"].includes(privacy) ? privacy : "private", selfDeclaredMadeForKids: channel.kids === "yes" },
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

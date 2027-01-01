// Instagram: a Reel (one video), a feed post (one image, or a carousel of up to 20) or Stories (each
// file its own story), through the Instagram API with Instagram Login. Three pages, chosen by the
// post's own choice of page, else by the card: English content (an English carousel, story or
// article, or the English video) to @sugimoto.visa, the English page for Canada and Europe
// (IG_USER_ID_ALT, IG_ACCESS_TOKEN_ALT); Persian EU cards to the Europe account (IG_USER_ID_EU,
// IG_ACCESS_TOKEN_EU); everything else to @sugimotovisa (IG_USER_ID, IG_ACCESS_TOKEN). Instagram fetches every file by
// URL, so it gets the app's signed media links, not the original links.

import crypto from "crypto";
import { signedMediaUrl, localCopy, lightCopy, siteOrigin } from "../media";
import { mediaItems } from "../model";
import { loadConnection, saveConnection } from "../connections";
import { IG_ACCOUNTS } from "../igAccounts";

const API = "https://graph.instagram.com/v21.0";
const TRIAL_API = "https://graph.instagram.com/v27.0";
const ACCOUNTS = {
  canada: { name: "Canada", id: "IG_USER_ID", token: "IG_ACCESS_TOKEN" },
  eu: { name: "EU", id: "IG_USER_ID_EU", token: "IG_ACCESS_TOKEN_EU" },
  // A third page, chosen per post in the composer; never picked by a market label.
  alt: { name: "sugimoto.visa", id: "IG_USER_ID_ALT", token: "IG_ACCESS_TOKEN_ALT" },
};
const REFRESH_EVERY = 7 * 24 * 3600 * 1000;
const checked = globalThis.__igTokenChecked || (globalThis.__igTokenChecked = {});

const hash = (t) => crypto.createHash("sha256").update(t).digest("hex").slice(0, 16);

// A long-lived token dies after 60 days unless refreshed, and the app cannot rewrite its own Render
// settings, so the refreshed token is kept encrypted with the calendar's other connections. A new
// token pasted into Render (a different hash) always wins over the stored one.
// A token pasted from the calendar's Channels panel (Dec 15 2026: Meta cut the @sugimoto.visa session
// after a password change, «Error validating access token: The session has been invalidated», and a new
// token could only go into Render) wins until a different token is set on Render after it.
const pastedFor = (c, env) => !!(c && c.pasted_at && c.token && c.env_at_paste === hash(env || ""));
async function tokenOf(market) {
  const a = ACCOUNTS[market];
  const env = (process.env[a.token] || "").trim();
  const c = await loadConnection("instagram_" + market);
  if (pastedFor(c, env)) return c.token;
  if (!env) return "";
  return c && c.from === hash(env) && c.token ? c.token : env;
}

// The page's id: the one its signed-in or pasted token opens (kept from Instagram's own answer), else
// the one on Render. A page connected only from the calendar then needs nothing on Render.
async function idOf(market) {
  const a = ACCOUNTS[market];
  const env = (process.env[a.token] || "").trim();
  const c = await loadConnection("instagram_" + market);
  if (pastedFor(c, env) && c.user_id) return String(c.user_id);
  return (process.env[a.id] || "").trim();
}

// The page's handle a token must belong to, without the @.
const handleOf = (market) => String(IG_ACCOUNTS[market] || "").replace(/^@/, "").toLowerCase();

// A new token for one page, pasted by the admin: checked against Instagram (it must open that very
// page) and kept encrypted with the other connections. Returns the page's username.
export async function setToken(market, raw) {
  const a = ACCOUNTS[market];
  if (!a) throw new Error("unknown Instagram page");
  const token = String(raw || "").trim().replace(/^Bearer\s+/i, "");
  if (!/^[A-Za-z0-9_\-|.]{40,}$/.test(token)) throw new Error("that does not look like an Instagram access token");
  const res = await fetch(`${API}/me?` + new URLSearchParams({ fields: "user_id,username", access_token: token }), { signal: AbortSignal.timeout(20000) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw new Error("Instagram refused this token: " + ((d.error && d.error.message) || res.status));
  const want = handleOf(market);
  if (want && String(d.username || "").toLowerCase() !== want) throw new Error(`this token opens @${d.username}, not @${want}`);
  const env = (process.env[a.token] || "").trim();
  const prev = await loadConnection("instagram_" + market);
  await saveConnection("instagram_" + market, { token, user_id: d.user_id ? String(d.user_id) : "", username: d.username || "", from: hash(env), env_at_paste: hash(env), pasted_at: Date.now(), refreshed_at: Date.now() }, prev ? prev._label : "");
  checked[market] = 0;
  return d.username;
}

// Sign in with Instagram from the calendar (Dec 19 2026: Meta's own token generator opened a pop-up
// that stayed blank in Safari, so a page whose session Meta cut could not get a new token at all).
// Needs the Instagram app's ID and secret on Render (IG_APP_ID, IG_APP_SECRET: «API setup with
// Instagram login» in the app's dashboard) and the callback address registered under «Set up
// Instagram business login» → OAuth redirect URIs. The token it gets is kept exactly like a pasted one.
export const LOGIN_PATH = "/api/calendar/connect/instagram/callback";
export const loginReady = () => !!(process.env.IG_APP_ID && process.env.IG_APP_SECRET);
const SCOPES = process.env.IG_LOGIN_SCOPES || "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_insights";

export function loginUrl(redirect, state) {
  // force_reauth: the browser may still be signed in to another of the three pages.
  return "https://www.instagram.com/oauth/authorize?" + new URLSearchParams({
    force_reauth: "true", client_id: process.env.IG_APP_ID, redirect_uri: redirect, response_type: "code", scope: SCOPES, state,
  });
}

export async function finishLogin(market, code, redirect) {
  if (!ACCOUNTS[market]) throw new Error("unknown Instagram page");
  const form = new URLSearchParams({
    client_id: process.env.IG_APP_ID, client_secret: process.env.IG_APP_SECRET, grant_type: "authorization_code",
    redirect_uri: redirect, code: String(code || "").replace(/#_$/, ""),
  });
  const res = await fetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.access_token) throw new Error("Instagram sign-in: " + (d.error_message || (d.error && d.error.message) || res.status));
  // The sign-in gives a one-hour token; the long one lasts 60 days and is refreshed weekly.
  const res2 = await fetch("https://graph.instagram.com/access_token?" + new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: process.env.IG_APP_SECRET, access_token: d.access_token }), { signal: AbortSignal.timeout(20000) });
  const d2 = await res2.json().catch(() => ({}));
  if (!res2.ok || !d2.access_token) throw new Error("Instagram long-lived token: " + ((d2.error && d2.error.message) || res2.status));
  return setToken(market, d2.access_token);
}

export async function refreshTokens() {
  for (const market of Object.keys(ACCOUNTS)) {
    const env = (process.env[ACCOUNTS[market].token] || "").trim();
    if (Date.now() - (checked[market] || 0) < 12 * 3600 * 1000) continue;
    const c0 = await loadConnection("instagram_" + market);
    if (!env && !pastedFor(c0, env)) continue;
    checked[market] = Date.now();
    const c = c0;
    const current = pastedFor(c, env) || (c && c.from === hash(env) && c.token) ? c : null;
    if (current && Date.now() - (current.refreshed_at || 0) < REFRESH_EVERY) continue;
    const res = await fetch("https://graph.instagram.com/refresh_access_token?" + new URLSearchParams({ grant_type: "ig_refresh_token", access_token: current ? current.token : env }));
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.access_token) {
      console.error(`[calendar] Instagram ${market} token refresh failed:`, (d.error && d.error.message) || res.status);
      continue;
    }
    const keep = current && current.pasted_at ? { pasted_at: current.pasted_at, env_at_paste: current.env_at_paste, user_id: current.user_id || "", username: current.username || "" } : {};
    await saveConnection("instagram_" + market, { token: d.access_token, from: hash(env), refreshed_at: Date.now(), ...keep }, c ? c._label : "");
  }
}

// The page's own posts (newest first), for the voice studies (lib/voice-study.js): caption, date,
// the file's address and the counts Instagram shows. `types` picks the kinds (VIDEO, IMAGE,
// CAROUSEL_ALBUM); up to `count` posts, read page by page.
export async function ownMedia(market = "canada", { types = ["VIDEO"], count = 100, maxPages = 30 } = {}) {
  const a = ACCOUNTS[market];
  const token = await tokenOf(market);
  const id = await idOf(market);
  if (!token || !id) throw new Error(`${a.id} / ${a.token} not set`);
  const fields = "id,caption,media_type,media_product_type,media_url,permalink,timestamp,like_count,comments_count";
  let url = `${API}/${id}/media?` + new URLSearchParams({ fields, limit: "50", access_token: token });
  const out = [];
  for (let page = 0; url && page < maxPages && out.length < count; page++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.error) throw new Error((d.error && d.error.message) || "Instagram " + res.status);
    for (const m of d.data || []) if (types.includes(m.media_type) && out.length < count) out.push(m);
    url = (d.paging && d.paging.next) || "";
  }
  return out;
}

export function ownVideos(market = "canada", { count = 100, maxPages = 30 } = {}) {
  return ownMedia(market, { types: ["VIDEO"], count, maxPages });
}

// The pictures of one of the page's carousels, in order: [{ id, media_type, media_url }].
export async function ownChildren(market, mediaId) {
  const token = await tokenOf(market);
  const res = await fetch(`${API}/${mediaId}/children?` + new URLSearchParams({ fields: "id,media_type,media_url,thumbnail_url", access_token: token }), { signal: AbortSignal.timeout(30000) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw new Error((d.error && d.error.message) || "Instagram " + res.status);
  return d.data || [];
}

// Views of one of the page's own videos, or null when the token cannot read insights.
export async function ownVideoViews(market, mediaId) {
  const token = await tokenOf(market);
  const res = await fetch(`${API}/${mediaId}/insights?` + new URLSearchParams({ metric: "views", access_token: token }), { signal: AbortSignal.timeout(20000) }).catch(() => null);
  const d = res ? await res.json().catch(() => ({})) : {};
  const v = d && d.data && d.data[0] && d.data[0].values && d.data[0].values[0];
  return v && Number.isFinite(Number(v.value)) ? Number(v.value) : null;
}

// The page's own figures for the leads dashboard (Hamed, Dec 31 2026: its two tokens on Meta's side died and
// Meta's token pop-up stays blank, so the dashboard reads the pages through this app's sign-in instead).
// Needs instagram_business_manage_insights on the page's token: a token from before that permission was
// granted answers the profile figures and an error per metric. Each metric is asked alone, so one that
// Meta renames or retires never takes the others with it. `days` (1-30) ends at the start of today, UTC.
const TOTALS = ["reach", "views", "accounts_engaged", "total_interactions", "likes", "comments", "shares", "saves", "replies", "profile_links_taps"];
const insightsCache = globalThis.__igInsights || (globalThis.__igInsights = new Map());
export const INSIGHT_PAGES = Object.keys(ACCOUNTS);
// Meta stamps a day's value with the moment it ends (the next day, morning UTC): name the day measured.
const dayBefore = (t) => { const d = new Date(String(t || "").slice(0, 10) + "T00:00:00Z"); return Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() - 86400000).toISOString().slice(0, 10); };

export async function pageInsights(market, { days = 7 } = {}) {
  if (!ACCOUNTS[market]) throw new Error("unknown Instagram page");
  days = Math.min(30, Math.max(1, Math.round(Number(days) || 7)));
  const key = market + ":" + days;
  const hit = insightsCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  const token = await tokenOf(market);
  const id = await idOf(market);
  const out = { page: market, handle: IG_ACCOUNTS[market], connected: !!(token && id) };
  if (!out.connected) return { ...out, error: "not connected: sign in with Instagram for this page in Settings → Connections" };
  const until = Math.floor(new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime() / 1000);
  const since = until - days * 86400;
  out.window = { since: new Date(since * 1000).toISOString(), until: new Date(until * 1000).toISOString(), days };
  const ask = async (path, params) => {
    const res = await fetch(`${API}/${path}?` + new URLSearchParams({ ...params, access_token: token }), { signal: AbortSignal.timeout(20000) }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: { message: String(e.message || e) } }) }));
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.error) throw new Error(((d.error && d.error.message) || "Instagram " + res.status).slice(0, 200));
    return d;
  };
  const errors = {};
  try {
    const me = await ask("me", { fields: "user_id,username,followers_count,follows_count,media_count" });
    Object.assign(out, { username: me.username || "", followers: me.followers_count ?? null, follows: me.follows_count ?? null, media_count: me.media_count ?? null });
  } catch (e) {
    return { ...out, error: "Instagram refused the page's token: " + e.message };
  }
  out.totals = {};
  await Promise.all(TOTALS.map(async (metric) => {
    try {
      const d = await ask(`${id}/insights`, { metric, period: "day", metric_type: "total_value", since: String(since), until: String(until) });
      const v = d.data && d.data[0] && d.data[0].total_value;
      out.totals[metric] = v && Number.isFinite(Number(v.value)) ? Number(v.value) : null;
    } catch (e) { errors[metric] = e.message; }
  }));
  out.daily = {};
  await Promise.all(["reach", "follower_count"].map(async (metric) => {
    try {
      const d = await ask(`${id}/insights`, { metric, period: "day", since: String(since), until: String(until) });
      out.daily[metric] = ((d.data && d.data[0] && d.data[0].values) || []).map((x) => ({ date: dayBefore(x.end_time), value: Number(x.value) || 0 }));
    } catch (e) { errors["daily_" + metric] = e.message; }
  }));
  if (out.daily.follower_count) out.totals.new_followers = out.daily.follower_count.reduce((n, x) => n + x.value, 0);
  if (Object.keys(errors).length) out.errors = errors;
  if (Object.keys(errors).length === TOTALS.length + 2) out.error = "no insights: the page's token lacks the insights permission; sign in with Instagram again for this page in Settings → Connections";
  out.read_at = new Date().toISOString();
  insightsCache.set(key, { at: Date.now(), data: out });
  return out;
}

async function whoAmI(market) {
  const token = await tokenOf(market);
  const res = await fetch(`${API}/me?` + new URLSearchParams({ fields: "username", access_token: token }));
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d.error) throw new Error((d.error && d.error.message) || String(res.status));
  return d.username;
}

// One line per page for the Channels panel and Settings → Connections: connected (the username the
// token opens), refused (Instagram's reason), or not connected; and where its token came from.
export async function status() {
  const parts = [];
  const pages = [];
  let any = false;
  for (const [market, a] of Object.entries(ACCOUNTS)) {
    const env = (process.env[a.token] || "").trim();
    const c = await loadConnection("instagram_" + market);
    const page = { market, handle: IG_ACCOUNTS[market], source: pastedFor(c, env) ? "app" : env ? "render" : "", since: (pastedFor(c, env) && c.pasted_at) || 0, refreshed_at: (c && c.refreshed_at) || 0 };
    if (!(await idOf(market)) || !(await tokenOf(market))) {
      parts.push(`${a.name}: not connected`);
      pages.push({ ...page, state: "missing" });
      continue;
    }
    try {
      const who = await whoAmI(market);
      parts.push(`${a.name}: @${who}`);
      pages.push({ ...page, state: String(who).toLowerCase() === handleOf(market) ? "ok" : "wrong", username: who });
      any = true;
    } catch (e) {
      const err = String(e.message || e).slice(0, 160);
      parts.push(`${a.name}: token rejected (${err.slice(0, 80)})`);
      pages.push({ ...page, state: "refused", error: err });
    }
  }
  const origin = siteOrigin();
  return { connected: any, detail: parts.join(" · "), pages, login: loginReady(), login_redirect: origin ? origin + LOGIN_PATH : "" };
}

export function marketOf(board, card) {
  const names = (card.labels || []).map((id) => ((board.labels || []).find((l) => l.id === id) || {}).name || "");
  return names.some((n) => n.toLowerCase() === "eu") ? "eu" : "canada";
}

async function callWith(method, path, params = {}, token) {
  // A trial reel's container is asked of the version Meta documents trial_params in (v27.0, Jan 2027): an older
  // version that ignored the parameter would post the reel to followers, which a trial must never do.
  const u = new URL((params && params.trial_params ? TRIAL_API : API) + path);
  const body = new URLSearchParams({ ...params, access_token: token });
  const res = method === "GET" ? await fetch(u + "?" + body) : await fetch(u, { method, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Instagram ${res.status}: ${(data.error && data.error.message) || JSON.stringify(data).slice(0, 200)}`);
  return data;
}

// Instagram downloads and processes each file before it can be used. A large Reel takes long:
// up to half an hour before giving up (the 491 MB BC PNP reel passed the old ten minutes).
async function ready(id, call, tries = 60) {
  let last = "";
  for (let n = 0; n < tries; n++) {
    const s = await call("GET", `/${id}`, { fields: "status_code,status" });
    last = s.status || s.status_code || "";
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error("Instagram could not process the media: " + (s.status || s.status_code));
    await new Promise((r) => setTimeout(r, 10000));
  }
  throw new Error(`Instagram took too long to process the media (last: ${last || "no status"})`);
}

async function publishContainer(ig, id, call, tries) {
  await ready(id, call, tries);
  const done = await call("POST", `/${ig}/media_publish`, { creation_id: id });
  const info = await call("GET", `/${done.id}`, { fields: "permalink" }).catch(() => ({}));
  return { id: done.id, url: info.permalink || "" };
}

const fileParam = (m, url) => (m.kind === "video" ? { video_url: url } : { image_url: url });

// A picture's description goes along as alt text. Instagram added the field for feed images
// lately; if this account's API version refuses it, the post goes out without it rather than fail.
async function container(call, ig, params, m) {
  if (!(m && m.kind === "image" && m.alt)) return call("POST", `/${ig}/media`, params);
  try {
    return await call("POST", `/${ig}/media`, { ...params, alt_text: m.alt });
  } catch (e) {
    if (!/alt_text|param/i.test(String(e.message || e))) throw e;
    return call("POST", `/${ig}/media`, params);
  }
}

export async function publish({ caption, media, format, channel = {}, boardId, cardId, market: asked }) {
  const market = ACCOUNTS[asked] ? asked : "canada";
  const a = ACCOUNTS[market];
  const ig = await idOf(market);
  const token = await tokenOf(market);
  if (!ig || !token) throw new Error(`the ${a.name} Instagram account is not connected: set ${a.id} and ${a.token}`);
  // a dead token says how to fix it, not only Instagram's words
  const call = (method, path, params) => callWith(method, path, params, token).catch((e) => {
    const m = String(e.message || e);
    if (/validating access token|session has been invalidated|access token has expired|OAuthException|code\":190/i.test(m)) {
      throw new Error(`${m} · Instagram cut this app's connection to ${IG_ACCOUNTS[market]}: sign in again as that page in Settings → Connections (or paste a new token there), then «Try again».`);
    }
    throw e;
  });
  const items = mediaItems(media);
  if (!items.length) throw new Error("Instagram needs a video or an image");
  const link = (i) => signedMediaUrl(boardId, cardId, 180, i);

  if (format === "story") {
    // Stories carry no caption; each file is posted as its own story, in order.
    const ids = [];
    for (const [i, m] of items.entries()) {
      const c = await call("POST", `/${ig}/media`, { media_type: "STORIES", ...fileParam(m, link(i)) });
      ids.push((await publishContainer(ig, c.id, call)).id);
    }
    return { id: ids.join(","), url: "" };
  }

  if (items.length > 1) {
    const children = [];
    for (const [i, m] of items.entries()) {
      const c = await container(call, ig, { is_carousel_item: "true", ...(m.kind === "video" ? { media_type: "VIDEO" } : {}), ...fileParam(m, link(i)) }, m);
      await ready(c.id, call);
      children.push(c.id);
    }
    const parent = await call("POST", `/${ig}/media`, { media_type: "CAROUSEL", children: children.join(","), caption: caption || "" });
    return publishContainer(ig, parent.id, call);
  }

  const m = items[0];
  const reel = format !== "post" && m.kind === "video";
  // A trial reel (Hamed, Jan 1 2027: his best reels posted again as trials) goes to non-followers only, and
  // MANUAL keeps it from followers until he shares it to them from the Instagram app; it never graduates
  // by itself. It is not shared to the feed, which is where followers would see it.
  const trial = reel && !!channel.trial;
  if (!reel && m.kind !== "image") throw new Error("an Instagram feed post needs an image; a Reel needs a video");
  // A large private file is served from this server's disk copy (lib/calendar/media.js) and Instagram
  // gets up to half an hour to fetch and process it. Its resumable upload is not offered to apps on
  // Instagram Login (Dec 4 2026: «The parameter video_url is required»), so Instagram always fetches.
  // a file over 200 MB goes as its lighter copy, made before Instagram is asked (an error here is told)
  const big = reel ? await localCopy(m.url).catch(() => null) : null;
  if (big) await lightCopy(m.url);
  const made = await container(call, ig, reel
    ? { media_type: "REELS", video_url: link(0) + (big ? "&v=ig" : ""), caption: caption || "", ...(trial ? { trial_params: JSON.stringify({ graduation_strategy: "MANUAL" }) } : { share_to_feed: "true" }) }
    : { image_url: link(0), caption: caption || "" }, m);
  return publishContainer(ig, made.id, call, big ? 180 : 60);
}

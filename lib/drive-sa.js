// Reading Hamed's Drive as the team's Google service account (Hamed, Dec 4 2026: «هر فایلی که توی این فولدر
// میذارم رو وقتی لینکش رو برات میفرستم بتونی بخونی»). The account (GOOGLE_SA_KEY, the JSON key of
// canada-visa-platform@sugimoto-n8n-automation) is a member of the shared drive that holds the video folders, so
// a file is read where it is, with no "anyone with the link" sharing. Read-only scope.
import crypto from "crypto";

const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const API = "https://www.googleapis.com/drive/v3";
let tok = { v: null, exp: 0 };

function key() {
  const raw = (process.env.GOOGLE_SA_KEY || "").trim();
  if (!raw) return null;
  const txt = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"); // pasted as JSON or base64
  const k = JSON.parse(txt);
  if (!k.client_email || !k.private_key) throw new Error("GOOGLE_SA_KEY is not a service account key");
  return { email: k.client_email, pem: k.private_key.replace(/\\n/g, "\n") };
}

// The account's own address, for telling people what to share a folder with.
export function saEmail() {
  try { return (key() || {}).email || ""; } catch { return ""; }
}

export function saEnabled() {
  try { return !!key(); } catch { return false; }
}

export async function saToken() {
  if (tok.v && Date.now() < tok.exp - 60000) return tok.v;
  const k = key();
  if (!k) throw new Error("GOOGLE_SA_KEY is not set");
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "RS256", typ: "JWT" });
  const body = b64({ iss: k.email, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${body}`).sign(k.pem).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${body}.${sig}` }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Google sign-in of the service account: " + (d.error_description || d.error || r.status));
  tok = { v: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 };
  return tok.v;
}

// A Drive link (file, folder, open?id=, uc?id=) or a bare id -> the id.
export function driveId(s) {
  const t = String(s || "").trim();
  const m = t.match(/\/(?:d|folders)\/([A-Za-z0-9_-]{10,})/) || t.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(t) ? t : null;
}

export async function saGet(path, params = {}, headers = {}) {
  const q = new URLSearchParams({ supportsAllDrives: "true", ...params });
  return fetch(`${API}${path}?${q}`, { headers: { Authorization: `Bearer ${await saToken()}`, ...headers }, cache: "no-store" });
}

export const FILE_FIELDS = "id,name,mimeType,size,modifiedTime,createdTime,parents,driveId,webViewLink";

export async function saMeta(id) {
  const r = await saGet(`/files/${encodeURIComponent(id)}`, { fields: FILE_FIELDS });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Drive ${r.status}: ${(d.error && d.error.message) || "not readable"}`), { status: r.status });
  return d;
}

export async function saList(folderId, max = 1000) {
  const out = [];
  let pageToken;
  do {
    const r = await saGet("/files", {
      q: `'${folderId}' in parents and trashed = false`, includeItemsFromAllDrives: "true", corpora: "allDrives",
      fields: `nextPageToken,files(${FILE_FIELDS})`, pageSize: "200", orderBy: "modifiedTime desc", ...(pageToken ? { pageToken } : {}),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Drive ${r.status}: ${(d.error && d.error.message) || "folder not readable"}`), { status: r.status });
    out.push(...(d.files || []));
    pageToken = d.nextPageToken;
  } while (pageToken && out.length < max);
  return out;
}

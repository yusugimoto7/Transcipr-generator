import { guard, json } from "../../../../lib/editing/auth";
import { Lfor } from "../../../../lib/i18n";
import { saEnabled, saEmail, saGet, saList, saMeta, driveId } from "../../../../lib/drive-sa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A ready carousel kept as a Drive folder (Hamed, Dec 7 2026: cover.png, 2.png … 9.png and a Google Doc
// «caption», pasted as a folder link in New post, and nothing read it). The folder is read as the
// team's service account, like the Video Editing files: its pictures become the post's files in order
// (cover first, then by number) and the Doc its caption. Nothing is shared by link: the publisher
// reads the same files as the service account when Instagram fetches them.
const MAX = 20; // a carousel holds up to 20 files (MAX_MEDIA)
const FOLDER = "application/vnd.google-apps.folder";
const DOC = "application/vnd.google-apps.document";

function order(a, b) {
  const cov = (n) => (/^cover\b/i.test(n) ? 0 : 1);
  return cov(a.name) - cov(b.name) || a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" });
}

export async function POST(request) {
  const g = await guard(request);
  if (g.res) return g.res;
  const t = Lfor(request);
  const body = await request.json().catch(() => ({}));
  const id = driveId(body.url);
  if (!id) return json({ error: t("لینک پوشهٔ Google Drive رو بذار", "paste a Google Drive folder link") }, 400);
  if (!saEnabled()) return json({ error: t("حساب سرویس گوگل روی سرور تنظیم نشده (GOOGLE_SA_KEY)", "the Google service account is not set on the server (GOOGLE_SA_KEY)") }, 503);
  const share = saEmail();
  try {
    const meta = await saMeta(id);
    if (meta.mimeType !== FOLDER) return json({ error: t("این لینک یه فایله، نه پوشه", "this link is a file, not a folder") }, 400);
    const files = await saList(id, 200);
    const pics = files.filter((f) => /^image\//.test(f.mimeType || "")).sort(order);
    if (!pics.length) return json({ error: t("تو این پوشه عکسی نیست", "there is no picture in this folder") }, 400);
    let caption = "";
    const doc = files.find((f) => /caption|کپشن/i.test(f.name || "") && (f.mimeType === DOC || /^text\//.test(f.mimeType || "")));
    if (doc) {
      const r = doc.mimeType === DOC ? await saGet(`/files/${doc.id}/export`, { mimeType: "text/plain" }) : await saGet(`/files/${doc.id}`, { alt: "media" });
      if (r.ok) caption = (await r.text()).replace(/^﻿/, "").replace(/\r\n/g, "\n").trim();
    }
    const items = pics.slice(0, MAX).map((f) => ({ kind: "image", url: `https://drive.google.com/file/d/${f.id}/view`, name: f.name }));
    return json({ name: meta.name || "", items, caption, caption_from: doc ? doc.name : "", left_out: pics.slice(MAX).map((f) => f.name) });
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      return json({ error: t(`این پوشه برای اپ باز نیست: پوشه رو با ${share} به اشتراک بذار (Viewer کافیه)`, `the app cannot open this folder: share it with ${share} (Viewer is enough)`) }, 403);
    }
    return json({ error: String(e.message || e) }, 502);
  }
}

// One picture of such a folder, for the composer's thumbnails (the file is private, so Drive's own
// thumbnail link shows nothing).
export async function GET(request) {
  const g = await guard(request);
  if (g.res) return g.res;
  const id = driveId(new URL(request.url).searchParams.get("file"));
  if (!id || !saEnabled()) return new Response("not found", { status: 404 });
  const r = await saGet(`/files/${id}`, { alt: "media" }).catch(() => null);
  const type = (r && r.headers.get("content-type")) || "";
  if (!r || !r.ok || !/^image\//.test(type)) return new Response("not found", { status: 404 });
  return new Response(r.body, { headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600" } });
}

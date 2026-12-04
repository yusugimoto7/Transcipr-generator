import crypto from "crypto";
import { saEnabled, driveId, saMeta, saList, saGet } from "../../../../lib/drive-sa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A file or folder of Hamed's Drive, read as the team's service account (lib/drive-sa.js), for a development
// session that is sent a Drive link (Hamed, Dec 4 2026: «من دیگه لازم نباشه هر سری لینک باز برات بفرستم»).
// Open in access.js; the caller proves itself with DRIVE_READ_TOKEN (Authorization: Bearer …). Read-only.
//   ?id=<link or id>&meta=1      the file's name, type, size, dates
//   ?id=<folder>&list=1          the folder's items, newest first
//   ?id=<file>                   the file itself, byte ranges passed through (ffmpeg can seek in a video)
//   ?id=<Google Doc/Sheet>&as=text/plain|application/pdf|text/csv   exported
function allowed(request) {
  const want = process.env.DRIVE_READ_TOKEN || "";
  const got = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (want.length < 16 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const j = (o, status = 200) => Response.json(o, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request) {
  if (!allowed(request)) return j({ error: "not allowed" }, 401);
  if (!saEnabled()) return j({ error: "GOOGLE_SA_KEY is not set on this server" }, 503);
  const q = new URL(request.url).searchParams;
  const id = driveId(q.get("id"));
  if (!id) return j({ error: "give ?id= a Drive link or file id" }, 400);
  try {
    const meta = await saMeta(id);
    const folder = meta.mimeType === "application/vnd.google-apps.folder";
    if (q.get("meta")) return j(meta);
    if (folder || q.get("list")) return j({ folder: meta, files: folder ? await saList(id) : [] });
    if (meta.mimeType.startsWith("application/vnd.google-apps.")) {
      const as = q.get("as") || (meta.mimeType.endsWith(".spreadsheet") ? "text/csv" : "text/plain");
      const r = await saGet(`/files/${id}/export`, { mimeType: as });
      if (!r.ok) return j({ error: `Drive export ${r.status}` }, 502);
      return new Response(r.body, { headers: { "Content-Type": as, "Cache-Control": "no-store" } });
    }
    const range = request.headers.get("range");
    const r = await saGet(`/files/${id}`, { alt: "media" }, range ? { Range: range } : {});
    if (!r.ok && r.status !== 206) return j({ error: `Drive ${r.status}` }, 502);
    const headers = new Headers({ "Content-Type": meta.mimeType || "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "no-store",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meta.name || id)}` });
    for (const h of ["content-length", "content-range"]) if (r.headers.get(h)) headers.set(h, r.headers.get(h));
    return new Response(r.body, { status: r.status, headers });
  } catch (e) {
    return j({ error: String(e.message || e) }, e.status === 404 ? 404 : e.status === 403 ? 403 : 500);
  }
}

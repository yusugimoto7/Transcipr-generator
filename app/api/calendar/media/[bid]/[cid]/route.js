import sharp from "sharp";
import { getBoard, checkId, mediaItems } from "../../../../../../lib/calendar/model";
import fs from "fs";
import { checkMediaSig, openMedia, localCopy, lightCopy } from "../../../../../../lib/calendar/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Instagram takes JPEG pictures only, up to 8 MB ("The image format is not supported", Oct 24 2026:
// a carousel's slides are PNG); anything else is turned into a JPEG on the way out.
const IG_MAX_BYTES = 8 * 1024 * 1024;

// The card's video or image, streamed from Drive, for platforms that fetch media by URL
// (Instagram). Only with a valid signature from lib/calendar/media.js, valid for a few hours.
export async function GET(request, { params }) {
  const q = new URL(request.url).searchParams;
  const i = Math.max(0, Math.floor(Number(q.get("i")) || 0));
  if (!checkMediaSig(params.bid, params.cid, q.get("exp"), q.get("sig"), i)) return new Response("not found", { status: 404 });
  try {
    const b = await getBoard(params.bid);
    const card = b.cards.find((c) => c.id === checkId(params.cid));
    const item = card && mediaItems(card.media)[i];
    if (!item) return new Response("not found", { status: 404 });
    if (item.kind !== "image") {
      // `v=ig`: the copy made for Instagram (lib/calendar/media.js lightCopy); the signature covers the post, not the variant
      const copy = q.get("v") === "ig" ? await lightCopy(item.url) : await localCopy(item.url);
      if (copy) return fromDisk(request, copy);
    }
    const res = await openMedia(item.url);
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const size = Number(res.headers.get("content-length") || 0);
    if (item.kind === "image" && (type !== "image/jpeg" || !size || size > IG_MAX_BYTES)) {
      const input = Buffer.from(await res.arrayBuffer());
      const jpeg = await sharp(input)
        .rotate()
        .flatten({ background: "#ffffff" })
        .resize({ width: 1440, height: 1800, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92, mozjpeg: true })
        .toBuffer();
      return new Response(jpeg, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(jpeg.length), "Cache-Control": "no-store" } });
    }
    const headers = { "Content-Type": res.headers.get("content-type") || "application/octet-stream", "Cache-Control": "no-store" };
    if (res.headers.get("content-length")) headers["Content-Length"] = res.headers.get("content-length");
    return new Response(res.body, { headers });
  } catch (e) {
    return new Response(String(e.message || e), { status: 502 });
  }
}

// A file copied to disk (lib/calendar/media.js localCopy), whole or by byte range: Instagram reads a
// large video in pieces.
function fromDisk(request, { file, size, type }) {
  const m = String(request.headers.get("range") || "").match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(Number(m[2]), size - 1);
    } else start = Math.max(0, size - Number(m[2]));
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  const headers = { "Content-Type": type || "video/mp4", "Content-Length": String(end - start + 1), "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  if (m && (m[1] || m[2])) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  const body = request.method === "HEAD" ? null : diskStream(file, start, end);
  return new Response(body, { status: m && (m[1] || m[2]) ? 206 : 200, headers });
}

export async function HEAD(request, ctx) {
  return GET(request, ctx);
}

// Read on demand, a piece at a time; a platform that hangs up mid-file just ends it (Readable.toWeb
// threw «Controller is already closed» when Instagram dropped a connection).
function diskStream(file, start, end) {
  let fd = null;
  let pos = start;
  const close = () => {
    if (fd !== null) fs.close(fd, () => {});
    fd = null;
  };
  return new ReadableStream({
    async pull(controller) {
      try {
        if (fd === null) fd = await new Promise((ok, no) => fs.open(file, "r", (e, d) => (e ? no(e) : ok(d))));
        const len = Math.min(256 * 1024, end - pos + 1);
        if (len <= 0) {
          close();
          return controller.close();
        }
        const buf = Buffer.alloc(len);
        const n = await new Promise((ok, no) => fs.read(fd, buf, 0, len, pos, (e, r) => (e ? no(e) : ok(r))));
        if (!n) {
          close();
          return controller.close();
        }
        pos += n;
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, n));
      } catch (e) {
        close();
        try { controller.error(e); } catch (_) {}
      }
    },
    cancel: close,
  });
}

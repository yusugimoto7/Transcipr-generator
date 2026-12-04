// The card's video or image, for the channels. Drive links are turned into their download form.
// Instagram fetches media by URL, so the app serves it through a signed, short-lived link of its
// own (/api/calendar/media/...): the platform never needs access to Drive.

import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";

const MAX_BYTES = 1024 * 1024 * 1024;

export function downloadUrl(url) {
  const u = String(url || "");
  const m = u.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || (/drive\.google\.com/.test(u) && u.match(/[?&]id=([A-Za-z0-9_-]{10,})/));
  return m ? `https://drive.usercontent.google.com/download?id=${m[1]}&export=download&confirm=t` : u;
}

const isFile = (res) => res.ok && !(res.headers.get("content-type") || "").includes("text/html");

// A Video Editing file is in Hamed's Drive shared with him alone (the worker never shares a
// finished file with "anyone with the link"), so its link answers with Google's sign-in page (Dec 4
// 2026: the first post scheduled from «Add to content calendar» would have failed at its hour).
// Read it then as the team's service account, when one is set and the file is shared with it;
// else the same version's review copy, which the worker shares by link (the same cut at 720×1280).
async function privateDriveFile(url) {
  const m = String(url || "").match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || String(url || "").match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (!m) return null;
  try {
    const sa = await import("../drive-sa.js");
    if (sa.saEnabled()) {
      const r = await sa.saGet(`/files/${m[1]}`, { alt: "media" });
      if (isFile(r)) return { res: r, via: "service account" };
    }
  } catch (_) {}
  try {
    const { list } = await import("../editing/store.js");
    const run = (await list("runs/")).map((x) => x.data).find((r) => r && r.delivery && r.delivery.file_id === m[1]);
    const pv = run && run.result && run.result.preview;
    if (pv && pv.id) {
      const r = await fetch(`https://drive.usercontent.google.com/download?id=${pv.id}&export=download&confirm=t`, { redirect: "follow" });
      if (isFile(r)) return { res: r, via: "review copy" };
    }
  } catch (_) {}
  return null;
}

export async function openMedia(url) {
  const res = await fetch(downloadUrl(url), { redirect: "follow" });
  if (isFile(res)) return res;
  const other = /drive\.google\.com|drive\.usercontent/.test(String(url)) ? await privateDriveFile(url) : null;
  if (other) {
    console.log(`[calendar] ${url} is not shared by link: sent the ${other.via}`);
    return other.res;
  }
  throw new Error("the media link cannot be downloaded (Drive: share as “Anyone with the link”)");
}

// Download to a temporary file: uploads to the platforms go in chunks with known sizes.
export async function downloadMedia(url) {
  const res = await openMedia(url);
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_BYTES) throw new Error("the media file is larger than 1 GB");
  const file = path.join(os.tmpdir(), "cal-" + crypto.randomUUID());
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
  const size = fs.statSync(file).size;
  let mime = (res.headers.get("content-type") || "").split(";")[0];
  if (!mime || mime === "application/octet-stream") mime = /\.(jpe?g)$/i.test(url) ? "image/jpeg" : /\.png$/i.test(url) ? "image/png" : "video/mp4";
  return { file, size, mime, cleanup: () => fs.promises.unlink(file).catch(() => {}) };
}

export function readChunk(file, start, length) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, start);
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

function secret() {
  return process.env.EDITING_SESSION_SECRET || "";
}

// Only the site's own address counts: APP_URL once held the sign-in page
// (".../editing/login?next=..."), so every link built from it (Instagram's pictures, the video's
// callback) led to that page instead.
export function siteOrigin() {
  for (const v of [process.env.APP_URL, process.env.RENDER_EXTERNAL_URL]) {
    try {
      if (v) return new URL(v).origin;
    } catch {}
  }
  return "";
}

export function appUrl(req) {
  const env = siteOrigin();
  if (env) return env;
  if (req) return new URL(req.url).origin;
  return "";
}

// `i` picks one file of a carousel or a set of stories; the first file signs as it always did.
const signed = (boardId, cardId, exp, i) => `${boardId}:${cardId}:${exp}` + (Number(i) > 0 ? `:${Number(i)}` : "");

export function signedMediaUrl(boardId, cardId, minutes = 120, i = 0) {
  const exp = Date.now() + minutes * 60000;
  const sig = crypto.createHmac("sha256", secret()).update(signed(boardId, cardId, exp, i)).digest("hex").slice(0, 32);
  return `${appUrl()}/api/calendar/media/${boardId}/${cardId}?exp=${exp}&sig=${sig}${Number(i) > 0 ? `&i=${Number(i)}` : ""}`;
}

export function checkMediaSig(boardId, cardId, exp, sig, i = 0) {
  if (!secret() || !(Number(exp) > Date.now())) return false;
  const want = crypto.createHmac("sha256", secret()).update(signed(boardId, cardId, exp, i)).digest("hex").slice(0, 32);
  return want.length === String(sig || "").length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(String(sig)));
}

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
// Never the review copy instead (Hamed, Dec 4 2026: «حتما نسخه اصلی بره»): the post fails with the reason.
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
  return null;
}

// The 515 MB BC PNP reel killed the 512 MB server twice on Dec 4 2026 while Instagram fetched it:
// streamed from Drive straight through the route, the bytes piled up in memory faster than Instagram
// read them. A video read as the service account is therefore first copied to the server's disk with
// Node's own https (true back-pressure, nothing held in memory) and served from there, with byte
// ranges, for as long as the platforms keep asking (a few hours). One copy per file at a time.
const KEEP_MS = 6 * 60 * 60 * 1000;
const copying = (globalThis.__calMediaCopies ||= new Map());

function driveFileId(url) {
  const m = String(url || "").match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || String(url || "").match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return m ? m[1] : "";
}

function httpsToFile(href, headers, file, hops = 0) {
  return new Promise((resolve, reject) => {
    import("https").then(({ default: https }) => {
      const req = https.get(href, { headers }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
          res.resume();
          return httpsToFile(new URL(res.headers.location, href).href, headers, file, hops + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200 || String(res.headers["content-type"] || "").includes("text/html")) {
          res.resume();
          return reject(new Error(`Drive answered ${res.statusCode}`));
        }
        pipeline(res, fs.createWriteStream(file)).then(() => resolve({ type: String(res.headers["content-type"] || "video/mp4").split(";")[0] }), reject);
      });
      req.setTimeout(10 * 60 * 1000, () => req.destroy(new Error("Drive download timed out")));
      req.on("error", reject);
    }, reject);
  });
}

function sweepCopies() {
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (!f.startsWith("cal-copy-")) continue;
      const full = path.join(os.tmpdir(), f);
      if (Date.now() - fs.statSync(full).mtimeMs > KEEP_MS) fs.rmSync(full, { force: true });
    }
  } catch (_) {}
}

// { file, size, type } of a private Drive file copied to disk, or null when it is not one (a public
// link, another host, no service account): those are streamed as before.
export async function localCopy(url) {
  const id = /drive\.google\.com|drive\.usercontent/.test(String(url)) ? driveFileId(url) : "";
  if (!id) return null;
  const sa = await import("../drive-sa.js");
  if (!sa.saEnabled()) return null;
  const file = path.join(os.tmpdir(), `cal-copy-${id}`);
  const meta = file + ".json";
  try {
    const m = JSON.parse(fs.readFileSync(meta, "utf8"));
    if (fs.statSync(file).size === m.size && Date.now() - m.at < KEEP_MS) return { file, size: m.size, type: m.type };
  } catch (_) {}
  if (!copying.has(id)) {
    copying.set(
      id,
      (async () => {
        // a public link needs no copy: let the caller stream it
        const pub = await fetch(downloadUrl(url), { method: "HEAD", redirect: "follow" }).catch(() => null);
        if (pub && isFile(pub)) return null;
        sweepCopies();
        const tmp = file + ".part";
        const { type } = await httpsToFile(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`, { Authorization: `Bearer ${await sa.saToken()}` }, tmp);
        const size = fs.statSync(tmp).size;
        if (size > MAX_BYTES) {
          fs.rmSync(tmp, { force: true });
          throw new Error("the media file is larger than 1 GB");
        }
        fs.renameSync(tmp, file);
        fs.writeFileSync(meta, JSON.stringify({ size, type, at: Date.now() }));
        console.log(`[calendar] ${url} is not shared by link: copied to disk as the service account (${Math.round(size / 1048576)} MB)`);
        return { file, size, type };
      })().finally(() => copying.delete(id))
    );
  }
  return copying.get(id);
}

// A full-quality file too big for Instagram to fetch and process in half an hour (Dec 4 2026: the
// 491 MB BC PNP reel stood at IN_PROGRESS for 30 minutes) goes to Instagram as a lighter copy made
// from that same file, never from the 720p review copy (Hamed: «حتما نسخه اصلی بره»; he approved this
// copy the same day): the same frame size, frame rate and sound, only compressed harder (H.264 at most
// 8 Mb/s, about the most Instagram keeps of any reel). ffmpeg runs as its own process through the heavy
// queue, on one thread with a short look-ahead, so it stays in the 512 MB server's memory.
const LIGHT_OVER = 200 * 1024 * 1024;

function encodeLight(input, output) {
  return new Promise((resolve, reject) => {
    import("child_process").then(({ spawn }) => {
      // measured on a 1080x1920 test video: about 113 MB at its peak (veryfast with a look-ahead took 250)
      const child = spawn("ffmpeg", ["-v", "error", "-y", "-threads", "1", "-filter_threads", "1", "-i", input,
        "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "superfast", "-crf", "20", "-maxrate", "8M", "-bufsize", "16M",
        "-pix_fmt", "yuv420p", "-threads", "1", "-x264-params", "ref=1:rc-lookahead=0:bframes=0:threads=1:sync-lookahead=0",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output], { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => (err = (err + d).slice(-800)));
      const timer = setTimeout(() => child.kill("SIGKILL"), 40 * 60 * 1000);
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error("ffmpeg could not make the lighter copy: " + (err.trim() || "exit " + code))); });
    }, reject);
  });
}

// { file, size, type } for Instagram: the disk copy itself when it is small enough, else its lighter copy.
export async function lightCopy(url) {
  const copy = await localCopy(url);
  if (!copy || copy.size <= LIGHT_OVER) return copy;
  const file = copy.file + ".ig.mp4";
  try {
    const st = fs.statSync(file);
    if (st.size > 0 && Date.now() - st.mtimeMs < KEEP_MS) return { file, size: st.size, type: "video/mp4" };
  } catch (_) {}
  const key = "light:" + copy.file;
  if (!copying.has(key)) {
    copying.set(
      key,
      (async () => {
        const { heavy } = await import("../heavy.js");
        const tmp = file + ".part.mp4";
        const t0 = Date.now();
        await heavy("ffmpeg", () => encodeLight(copy.file, tmp));
        fs.renameSync(tmp, file);
        const size = fs.statSync(file).size;
        console.log(`[calendar] lighter copy for Instagram: ${Math.round(copy.size / 1048576)} MB → ${Math.round(size / 1048576)} MB in ${Math.round((Date.now() - t0) / 1000)} s`);
        return { file, size, type: "video/mp4" };
      })().finally(() => copying.delete(key))
    );
  }
  return copying.get(key);
}

export async function openMedia(url) {
  const res = await fetch(downloadUrl(url), { redirect: "follow" });
  if (isFile(res)) return res;
  const other = /drive\.google\.com|drive\.usercontent/.test(String(url)) ? await privateDriveFile(url) : null;
  if (other) {
    console.log(`[calendar] ${url} is not shared by link: sent the ${other.via}`);
    return other.res;
  }
  throw new Error("the media link cannot be downloaded: the file in Drive is private (share it as “Anyone with the link”, or share it with the service account). The 720p review copy is never posted in its place: Hamed wants the original");
}

// Download to a temporary file: uploads to the platforms go in chunks with known sizes.
export async function downloadMedia(url) {
  const copy = await localCopy(url);
  if (copy) {
    // a copy of its own, so the cleanup never removes the one the media route serves
    const file = path.join(os.tmpdir(), "cal-" + crypto.randomUUID());
    await fs.promises.copyFile(copy.file, file);
    return { file, size: copy.size, mime: copy.type || "video/mp4", cleanup: () => fs.promises.unlink(file).catch(() => {}) };
  }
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

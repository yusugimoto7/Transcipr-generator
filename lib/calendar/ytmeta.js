// A YouTube upload's title, description and tags, by YouTube's own limits (YouTube API compliance,
// Dec 29 2026), shared by the composer (what people see while they write) and the upload itself.
// YouTube refuses "<" and ">" in a title or description, counts a title in characters (100) and a
// description in bytes (5000): Persian takes two bytes a letter, so about 2500 of them.

export const YT_TITLE_MAX = 100;
export const YT_DESC_BYTES = 5000;
export const YT_KIDS = ["yes", "no"];

const enc = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
export function bytesOf(s) {
  return enc ? enc.encode(String(s || "")).length : Buffer.byteLength(String(s || ""), "utf8");
}

// What is wrong with a title, as a pair for L(), or null.
export function titleProblem(t) {
  const v = String(t || "").trim();
  if (!v) return ["عنوان یوتیوب لازمه", "a YouTube title is needed"];
  if ([...v].length > YT_TITLE_MAX) return [`عنوان یوتیوب حداکثر ${YT_TITLE_MAX} حرفه`, `the YouTube title is at most ${YT_TITLE_MAX} characters`];
  if (/[<>]/.test(v)) return ["عنوان یوتیوب نباید < یا > داشته باشه", "the YouTube title cannot contain < or >"];
  return null;
}

// The description as YouTube takes it: no angle brackets, cut whole letters at 5000 bytes.
export function ytDescription(text) {
  let s = String(text || "").replace(/</g, "‹").replace(/>/g, "›");
  if (bytesOf(s) <= YT_DESC_BYTES) return s;
  const chars = [...s];
  let n = 0, out = "";
  for (const ch of chars) {
    const b = bytesOf(ch);
    if (n + b > YT_DESC_BYTES) break;
    n += b;
    out += ch;
  }
  return out;
}

// A title kept as typed when it is valid; an older post approved before titles were required gets one
// made from its caption, so it still goes out.
export function ytTitle(title, caption) {
  const v = String(title || "").trim() || String(caption || "").split("\n").map((x) => x.trim()).find(Boolean) || "Video";
  return [...v.replace(/[<>]/g, "")].slice(0, YT_TITLE_MAX).join("").trim() || "Video";
}

// The caption's hashtags as the video's tags (YouTube takes them without "#", 500 characters in all).
export function tagsOf(caption) {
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

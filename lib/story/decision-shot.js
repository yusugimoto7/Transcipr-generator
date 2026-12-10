// A court story's screenshot from the decision itself (Hamed, Dec 10 2026: «باید بری از سورس اصلی
// دادگاه رو پیدا کنی و از همان پاراگرافی که اونجا اومده … اسکرین شات بگیری و یه دونه بذاری در حد اینکه
// بیشتر از ۱۰ تا ۱۵ خط نشه»). The newsletter's page holds several decisions one after another, and a
// story of one of them showed the end of it and the start of the next. The court publishes every
// decision on its own site; the sentence the newsletter quotes is looked for there, and the shot is
// that paragraph (or the few paragraphs the quote runs over) and nothing else, at most MAX_LINES
// lines, with the quote highlighted. The court's page is drawn as it is, scripts out.

import { norm, locate } from "./match.js";
import { photographAreas } from "./hcti.js";
import { htmlIndex, markRange } from "./webshot.js";

const MAX_LINES = 15;
// canada.ca-style hosts leave a request that calls itself a browser hanging; the court's site
// answers the app's own name at once
const UA = "SugimotoTopicBot/1.0 (+https://sugimotovisa.com)";

// The decision's text alone: the court's page puts it in a frame of its own.
function frameUrl(url) {
  const u = String(url || "");
  if (/\/item\/\d+\/index\.do/.test(u) && !/iframe=true/.test(u)) return u + (u.includes("?") ? "&" : "?") + "iframe=true";
  return u;
}

async function fetchDecision(url) {
  const res = await fetch(frameUrl(url), { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "User-Agent": UA, Accept: "text/html" } });
  if (!res.ok) throw new Error(`the court's page answered ${res.status}`);
  return { html: await res.text(), finalUrl: res.url || url };
}

const CSS = `mark.sv-mark,mark.sv-main{background:#ffe14d !important;color:#111 !important;padding:0 2px;border-radius:3px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
html,body{overflow:visible !important;height:auto !important;background:#fff !important}
body{padding:0 14px !important}`;

// Runs in the page: the paragraph(s) the main quote stands in, as lines of text in page pixels.
function measureDecision(maxLines) {
  const sy = window.scrollY;
  const main = [...document.querySelectorAll("mark.sv-main")];
  if (!main.length) return null;
  const BLOCK = "p,li,blockquote,td,dd,h1,h2,h3,h4,h5,h6";
  const blocks = [];
  for (const m of main) {
    const b = m.closest(BLOCK) || m.parentElement;
    if (b && !blocks.includes(b)) blocks.push(b);
  }
  // the blocks between the first and the last (a quote that runs over a list inside its paragraph)
  const all = [...document.querySelectorAll(BLOCK)];
  const i0 = all.indexOf(blocks[0]);
  const i1 = all.indexOf(blocks[blocks.length - 1]);
  const span = i0 >= 0 && i1 >= i0 ? all.slice(i0, i1 + 1).filter((b) => !blocks.some((x) => x !== b && x.contains(b))) : blocks;
  const rects = span.map((b) => b.getBoundingClientRect());
  const top = Math.min(...rects.map((r) => r.top)) + sy;
  const bottom = Math.max(...rects.map((r) => r.bottom)) + sy;
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  // every line of text inside, merged by row
  const rows = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.nodeValue.trim()) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      const a = r.top + sy;
      const z = r.bottom + sy;
      if (r.height <= 0 || z < top - 1 || a > bottom + 1) continue;
      const row = rows.find((x) => Math.abs((x[0] + x[1]) / 2 - (a + z) / 2) < (z - a) / 2);
      if (row) {
        row[0] = Math.min(row[0], a);
        row[1] = Math.max(row[1], z);
      } else rows.push([a, z]);
    }
  }
  rows.sort((x, y) => x[0] - y[0]);
  const mr = main.flatMap((m) => [...m.getClientRects()]).filter((r) => r.height > 0);
  const markTop = Math.min(...mr.map((r) => r.top)) + sy;
  const markBottom = Math.max(...mr.map((r) => r.bottom)) + sy;
  // a long paragraph: the lines from just above the quote, at most maxLines of them
  let first = 0;
  let last = rows.length - 1;
  if (rows.length > maxLines) {
    const mFirst = Math.max(0, rows.findIndex((r) => r[1] > markTop));
    let mLast = rows.length - 1;
    for (let k = rows.length - 1; k >= 0; k--) if (rows[k][0] < markBottom) { mLast = k; break; }
    if (mLast - mFirst + 1 >= maxLines) {
      first = mFirst;
      last = mFirst + maxLines - 1;
    } else {
      const room = maxLines - (mLast - mFirst + 1);
      first = Math.max(0, mFirst - Math.min(2, room));
      last = Math.min(rows.length - 1, first + maxLines - 1);
      first = Math.max(0, last - maxLines + 1);
    }
  }
  const vw = document.documentElement.clientWidth;
  return {
    // an edge inside the paragraph sits halfway between two lines, so no part of the line beyond shows
    top: first === 0 ? Math.min(top, rows[0] ? rows[0][0] : top) - 10 : (rows[first - 1][1] + rows[first][0]) / 2,
    bottom: last === rows.length - 1 ? Math.max(bottom, rows[last] ? rows[last][1] : bottom) + 10 : (rows[last][1] + rows[last + 1][0]) / 2,
    left: Math.max(0, left - 10),
    right: Math.min(vw, right + 10),
    lines: last - first + 1,
  };
}

// url: the decision on the court's site; quote: the story's sentence; also: other key sentences,
// highlighted when they fall in the same lines. Returns a JPEG buffer, or null when the court's
// page does not carry the quote (the caller then uses the newsletter's page).
export async function decisionQuoteShot(url, quote, { also = [] } = {}) {
  if (!url || !quote) return null;
  const { html } = await fetchDecision(url);
  // the paragraph numbers ([1], [2]…) are left out of matching, so a quote that runs from one
  // paragraph into the next is still found; same length, so every position stays right
  const plain = html.replace(/(<a\b[^>]*reflex-paragAnchor[^>]*>)([\s\S]*?)(<\/a>)/gi, (m, a, inner, z) => a + inner.replace(/(^|>)([^<]*)/g, (mm, gt, txt) => gt + txt.replace(/\d/g, " ")) + z);
  const idx = htmlIndex(plain);
  // a mark starts and ends on whole words
  const whole = (a, b) => {
    while (a > 0 && /[A-Za-z0-9]/.test(html[a - 1])) a--;
    while (b < html.length && /[A-Za-z0-9]/.test(html[b])) b++;
    return [a, b];
  };
  const hit = locate(idx.text, quote);
  // a sentence is only shown from the decision when the decision has (nearly) all of it
  if (!hit || hit.end - hit.start < Math.min(norm(quote).length * 0.6, 160)) return null;
  const ranges = [[...whole(idx.pos[hit.start], idx.pos[hit.end - 1] + 1), "sv-main"]];
  for (const q of also) {
    const h = q && locate(idx.text, q);
    if (!h) continue;
    const r = [...whole(idx.pos[h.start], idx.pos[h.end - 1] + 1), "sv-mark"];
    if (!ranges.some(([a, b]) => r[0] < b && a < r[1])) ranges.push(r);
  }
  let out = html;
  for (const [a, b, cls] of ranges.sort((x, y) => y[0] - x[0])) out = markRange(out, a, b, cls);
  // a paragraph number inside the quote stays unmarked
  out = out.replace(/<mark class="sv-(?:main|mark)">([\s\[\]\d]*)<\/mark>/g, "$1");
  out = out.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<noscript[\s\S]*?<\/noscript>/gi, "");
  const base = `<base href="${frameUrl(url).replace(/"/g, "&quot;")}">`;
  out = /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (h) => h + base) : base + out;
  const scale = 2.5;
  const res = await photographAreas({
    html: out,
    css: CSS,
    width: 540,
    scale,
    measure: measureDecision,
    arg: MAX_LINES,
    plan: (m) => {
      const x = Math.floor(m.left);
      const width = Math.max(200, Math.ceil(m.right - m.left));
      return [{ x, y: Math.max(0, Math.floor(m.top)), width, height: Math.ceil(m.bottom - m.top) }];
    },
  });
  if (!res || !res.shots.length) return null;
  const sharp = (await import("sharp")).default;
  return sharp(res.shots[0]).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
}

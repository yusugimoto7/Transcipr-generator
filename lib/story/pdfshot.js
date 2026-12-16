// A real screenshot from a PDF (Lexbase): find the sentence a story quotes,
// render that page, mark the sentence like a highlighter and crop around it.
//
// pdf.js does both jobs, the text positions and the drawing, with a prebuilt
// canvas package, so nothing has to be installed on the server itself.

import path from "node:path";
import sharp from "sharp";
import { norm, locate } from "./match.js";

const SCALE = 2.5; // ~180 dpi: sharp on a phone, small enough to send
const PAD_PT = 14; // margin around the quote, in PDF points

let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjsPromise;
}

function assetDir(name) {
  return path.join(process.cwd(), "node_modules", "pdfjs-dist", name) + path.sep;
}

// The page's text as one normalised string, with the item each character
// came from.
function pageIndex(items) {
  let text = "";
  const owner = [];
  items.forEach((it, i) => {
    const n = norm(it.str);
    text += n;
    for (let k = 0; k < n.length; k++) owner.push(i);
  });
  return { text, owner };
}

function itemBox(it, viewport) {
  const [, , c, d, e, f] = it.transform;
  const h = it.height || Math.hypot(c, d) || 10;
  const [x1, y1] = viewport.convertToViewportPoint(e, f - h * 0.25);
  const [x2, y2] = viewport.convertToViewportPoint(e + it.width, f + h);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

// The part of the page a story shows (Hamed, Nov 11 2026: "the full screenshot, not one or two
// sentences"): the page's whole text width, as tall as the story has room for (`ratio` = height over
// width), with the highlights a third of the way down so the lines before them show what they follow.
function pageWindow(allBoxes, marks, W, H, ratio, within = null) {
  const pad = PAD_PT * SCALE;
  const left = Math.max(0, Math.floor(Math.min(...allBoxes.map((b) => b.x)) - pad));
  const right = Math.min(W, Math.ceil(Math.max(...allBoxes.map((b) => b.x + b.w)) + pad));
  // `within`: the one item of the page the story is about (a newsletter page holds several court
  // decisions; Hamed, Nov 12 2026: "the screenshot must include only the relevant court decision").
  // The shot never reaches into the item above or below it.
  let cTop = Math.max(0, (within ? within.top : Math.min(...allBoxes.map((b) => b.y))) - pad * (within ? 0.5 : 1));
  let cBottom = Math.min(H, (within ? within.bottom : Math.max(...allBoxes.map((b) => b.y + b.h))) + pad * (within ? 0.5 : 1));
  if (within) {
    // the margin around the item stops at the neighbouring lines
    const above = allBoxes.filter((b) => b.y + b.h <= within.top + 1).map((b) => b.y + b.h);
    const below = allBoxes.filter((b) => b.y >= within.bottom - 1).map((b) => b.y);
    if (above.length) cTop = Math.max(cTop, Math.max(...above) + 2);
    if (below.length) cBottom = Math.min(cBottom, Math.min(...below) - 2);
    const inside = marks.filter((b) => b.y + b.h / 2 >= within.top && b.y + b.h / 2 <= within.bottom);
    if (inside.length) marks = inside;
  }
  const width = right - left;
  const maxH = Math.min(cBottom - cTop, Math.round(width * ratio));
  const mTop = Math.min(...marks.map((b) => b.y));
  const mBottom = Math.max(...marks.map((b) => b.y + b.h));
  let top = mBottom - mTop + pad * 2 >= maxH ? mTop - pad : mTop - (maxH - (mBottom - mTop)) * 0.3;
  top = Math.max(cTop, Math.min(top, cBottom - maxH));
  // no edge through a line of text: an edge inside one moves up to just above it
  const clear = (y) => {
    for (let k = 0; k < 20; k++) {
      const b = allBoxes.find((x) => x.y < y && y < x.y + x.h);
      if (!b) return y;
      y = b.y - 2;
    }
    return y;
  };
  // an item's own edges are already between lines; only a cut inside it is moved
  top = Math.max(0, within && top <= cTop + 1 ? top : clear(top));
  const bottom = within && top + maxH >= cBottom - 1 ? Math.min(H, top + maxH) : clear(Math.min(H, top + maxH));
  return { left, top: Math.floor(top), width, height: Math.max(1, Math.floor(bottom - top)) };
}

// Where one item of the issue sits on a page: from its heading (or its first line) to its last line.
// The item's stored text and the page never agree on every character, so its start and its end are
// each looked for by a run of their letters; an end that is on another page leaves that side open.
function itemExtent(item, text, owner, items, viewport, quoteAt) {
  if (!item || !item.text) return null;
  // what the figure reader added is not in the PDF's own text (lib/newsletter/figures.js)
  const t = norm(String(item.text).replace(/\[TABLE OR FIGURE printed here as a picture;[\s\S]*?end of the picture\]/g, " "));
  if (t.length < 60) return null;
  const find = (probe, from = 0) => (probe.length >= 20 ? text.indexOf(probe, from) : -1);
  let start = -1;
  for (const off of [0, 15, 40, 80]) {
    const i = find(t.slice(off, off + 50));
    if (i >= 0 && i <= quoteAt) {
      start = i;
      break;
    }
  }
  let end = -1;
  for (const off of [0, 15, 40, 80]) {
    const probe = t.slice(Math.max(0, t.length - off - 50), t.length - off);
    const i = text.lastIndexOf(probe);
    if (probe.length >= 20 && i >= 0 && i + probe.length >= quoteAt) {
      end = i + probe.length - 1;
      break;
    }
  }
  if (start < 0 && end < 0) return null;
  const boxAt = (k) => itemBox(items[owner[k]], viewport);
  let top = start >= 0 ? boxAt(start).y : 0;
  // the item's heading sits just above its first line
  const title = norm(item.title || "");
  if (start >= 0 && title.length >= 12) {
    const ti = text.lastIndexOf(title.slice(0, 40), start);
    if (ti >= 0 && start - ti < title.length + 200) top = Math.min(top, boxAt(ti).y);
  }
  const eb = end >= 0 ? boxAt(end) : null;
  return { top: start >= 0 ? top : 0, bottom: eb ? eb.y + eb.h : Infinity };
}

// The paragraph a quote stands in, as page rows: from the quote's first row up and from its last row
// down, as long as the gap to the next row is an ordinary line gap (a heading or a new paragraph
// leaves a wider one), then at most `maxLines` rows, starting just above the quote.
const MAX_LINES = 15;
function paragraphOf(boxes, marks, maxLines) {
  if (!boxes.length || !marks.length) return null;
  const rows = [];
  for (const b of [...boxes].sort((p, q) => p.y - q.y)) {
    const mid = b.y + b.h / 2;
    const row = rows.find((r) => Math.abs((r.top + r.bottom) / 2 - mid) < Math.min(r.bottom - r.top, b.h) / 2);
    if (row) {
      row.top = Math.min(row.top, b.y);
      row.bottom = Math.max(row.bottom, b.y + b.h);
      row.left = Math.min(row.left, b.x);
    } else rows.push({ top: b.y, bottom: b.y + b.h, left: b.x });
  }
  rows.sort((p, q) => p.top - q.top);
  if (rows.length < 2) return null;
  const pitches = rows.slice(1).map((r, i) => r.top - rows[i].top).filter((d) => d > 0).sort((p, q) => p - q);
  const pitch = pitches[Math.floor(pitches.length / 2)] || 12;
  const mTop = Math.min(...marks.map((b) => b.y + b.h / 2));
  const mBottom = Math.max(...marks.map((b) => b.y + b.h / 2));
  let a = rows.findIndex((r) => r.bottom >= mTop);
  let z = -1;
  for (let k = rows.length - 1; k >= 0; k--) if (rows[k].top <= mBottom) { z = k; break; }
  if (a < 0 || z < a) return null;
  const mFirst = a;
  const mLast = z;
  const joined = (i) => rows[i + 1].top - rows[i].top <= pitch * 1.35;
  while (a > 0 && joined(a - 1)) a--;
  while (z < rows.length - 1 && joined(z)) z++;
  if (z - a + 1 > maxLines) {
    if (mLast - mFirst + 1 >= maxLines) {
      a = mFirst;
      z = mFirst + maxLines - 1;
    } else {
      const start = Math.max(a, mFirst - Math.min(2, maxLines - (mLast - mFirst + 1)));
      z = Math.min(z, start + maxLines - 1);
      a = Math.max(a, z - maxLines + 1);
    }
  }
  const before = a > 0 ? rows[a - 1].bottom : rows[a].top - pitch;
  const after = z < rows.length - 1 ? rows[z + 1].top : rows[z].bottom + pitch;
  return { top: (before + rows[a].top) / 2, bottom: (rows[z].bottom + after) / 2 };
}

// The first heading below the quote: where the next part of the issue starts (Hamed, Dec 16 2026, a
// story's shot ended with «IMMIGRATION JURISPRUDENCE (during previous 30 days) FEDERAL COURT» and the
// next court item's first line: an item's stored text runs to where the next ITEM starts, so it holds
// the section heading between them, and the crop trusted it). A heading is a row mostly in capitals
// («IMMIGRATION JURISPRUDENCE … FEDERAL COURT», «1. PAVEL BELENKIN …»), or a numbered capitalised name.
// Returns its top, or Infinity.
function headingBelow(textBoxes, afterY) {
  const rows = [];
  for (const { it, b } of [...textBoxes].sort((p, q) => p.b.y - q.b.y)) {
    if (b.y < afterY) continue;
    const mid = b.y + b.h / 2;
    const row = rows.find((r) => Math.abs((r.top + r.bottom) / 2 - mid) < Math.min(r.bottom - r.top, b.h) / 2);
    if (row) {
      row.top = Math.min(row.top, b.y);
      row.bottom = Math.max(row.bottom, b.y + b.h);
      row.parts.push({ x: b.x, s: it.str });
    } else rows.push({ top: b.y, bottom: b.y + b.h, parts: [{ x: b.x, s: it.str }] });
  }
  rows.sort((p, q) => p.top - q.top);
  for (const r of rows) {
    const s = r.parts.sort((p, q) => p.x - q.x).map((x) => x.s).join(" ").replace(/\s+/g, " ").trim();
    // a parenthesis inside a heading may be in small letters: «(during previous 30 days)»
    const bare = s.replace(/\([^)]*\)/g, " ");
    const upper = (bare.match(/[A-Z]/g) || []).length;
    const lower = (bare.match(/[a-z]/g) || []).length;
    const words = (bare.match(/[A-Z]{3,}/g) || []).length;
    if ((upper >= 12 && words >= 2 && upper >= (upper + lower) * 0.75) || /^\d{1,2}[.)]\s+[A-Z][A-Z'’.-]+\s+[A-Z][A-Z'’.-]+/.test(s)) return r.top;
  }
  return Infinity;
}

// A line of the page's running header or footer: the publisher's marks wherever they stand, or any
// short line in the page's top 9% or bottom 7% (a page number, a running title).
const RUNNING_RE = /\bISSN\b|registered trademark|\bcopyright\b|©|no reproduction|without the express|written permission|lexbase volume|\bvolume\s+\d+\s*,?\s*issue\b|^\s*[-–]?\s*\d{1,3}\s*[-–]?\s*$|^\s*['‘’"]?lexbase['‘’"]?\s*$/i;
function isRunning(str, b, H) {
  const mid = b.y + b.h / 2;
  const edge = mid < H * 0.09 || mid > H * 0.93;
  if (RUNNING_RE.test(str)) return mid < H * 0.2 || mid > H * 0.85;
  return edge && String(str).trim().length < 90;
}

// buffers: the issue's PDF files; quote: the page's sentence, also: the other important sentences
// (highlighted too when they are on the same page); item: { title, text } of the newsletter item the
// story is about, which the shot stays inside. Returns { jpeg, width, height, page } or null when no
// page carries the quote.
// `plain`: nothing is highlighted (the sentence only finds the place: an item shown from its heading
// because the story's own sentence is inside a picture of the page, a table, Nov 25 2026).
// `paragraph`: a court item (Hamed, Dec 10 2026): only the paragraph the quote stands in, at most
// MAX_LINES lines, never the end of one decision and the start of the next.
export async function pdfQuoteShot(buffers, quote, { also = [], ratio = 0.95, item = null, plain = false, paragraph = false } = {}) {
  const { getDocument } = await pdfjs();
  for (const buf of buffers) {
    const doc = await getDocument({
      data: new Uint8Array(buf),
      standardFontDataUrl: assetDir("standard_fonts"),
      cMapUrl: assetDir("cmaps"),
      cMapPacked: true,
      isEvalSupported: false,
    }).promise;
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        const items = content.items.filter((it) => it.str !== undefined);
        const { text, owner } = pageIndex(items);
        const hit = locate(text, quote);
        if (!hit) continue;
        const hits = [hit, ...also.map((q) => q && locate(text, q)).filter((h) => h && !(h.start < hit.end && hit.start < h.end))];

        const viewport = page.getViewport({ scale: SCALE });
        // A PDF item is usually a whole line; the first and last are cut to
        // the quoted characters, in proportion to their length.
        const firstOf = new Map();
        owner.forEach((i, k) => firstOf.has(i) || firstOf.set(i, k));
        const boxesOf = (h) => {
          const span = new Map();
          for (let k = h.start; k < h.end; k++) {
            const i = owner[k];
            const s = span.get(i) || { first: k, last: k };
            s.last = k;
            span.set(i, s);
          }
          return [...span.entries()].map(([i, s]) => {
            const b = itemBox(items[i], viewport);
            const len = norm(items[i].str).length || 1;
            const a = (s.first - firstOf.get(i)) / len;
            const z = (s.last + 1 - firstOf.get(i)) / len;
            return { ...b, x: b.x + b.w * a, w: b.w * (z - a) };
          });
        };
        const boxes = hits.flatMap(boxesOf);
        const W = Math.ceil(viewport.width);
        const H = Math.ceil(viewport.height);
        // The page's running header and footer (ISSN, «LEXBASE Registered Trademark», copyright, volume
        // and issue, page number) never show in a story (Hamed, Dec 9 2026: «اسکرینشات‌ها به هیچ وجه
        // فوتر و هدر متن رو نیاره که معلوم باشه سورس مطلب کجاست»). The shot stays between them and
        // anything of them that still falls inside is painted white.
        const textBoxes = items.filter((it) => it.str.trim()).map((it) => ({ it, b: itemBox(it, viewport) }));
        const running = textBoxes.filter(({ it, b }) => isRunning(it.str, b, H)).map(({ b }) => b);
        const runTop = running.filter((b) => b.y + b.h / 2 < H / 2);
        const runBottom = running.filter((b) => b.y + b.h / 2 >= H / 2);
        const bodyTop = runTop.length ? Math.max(...runTop.map((b) => b.y + b.h)) + 4 : 0;
        const bodyBottom = runBottom.length ? Math.min(...runBottom.map((b) => b.y)) - 4 : H;
        const allBoxes = textBoxes.map(({ b }) => b).filter((b) => b.y >= bodyTop && b.y + b.h <= bodyBottom);
        const { canvas, context } = doc.canvasFactory.create(W, H);
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, W, H);
        await page.render({ canvasContext: context, viewport, canvas }).promise;

        // Highlighter: multiply keeps the ink black under the colour.
        if (!plain) {
          context.save();
          context.globalCompositeOperation = "multiply";
          context.fillStyle = "#ffe14d";
          for (const b of boxes) context.fillRect(b.x - 3, b.y, b.w + 6, b.h);
          context.restore();
        }

        context.fillStyle = "#ffffff";
        for (const b of running) context.fillRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
        if (runTop.length) context.fillRect(0, 0, W, bodyTop);
        if (runBottom.length) context.fillRect(0, bodyBottom, W, H - bodyBottom);

        const ext = itemExtent(item, text, owner, items, viewport, hit.start);
        const within = {
          top: Math.max(bodyTop, ext ? ext.top : 0),
          bottom: Math.min(bodyBottom, ext && ext.bottom !== Infinity ? ext.bottom : Math.max(...allBoxes.map((b) => b.y + b.h))),
        };
        // never past the next heading below the quote: the next section or item of the issue
        const mainBottom = Math.max(...boxesOf(hit).map((b) => b.y + b.h));
        const nextHead = headingBelow(textBoxes.filter(({ b }) => b.y >= bodyTop && b.y + b.h <= bodyBottom), mainBottom + 1);
        if (nextHead !== Infinity && nextHead < within.bottom + 4) within.bottom = Math.min(within.bottom, nextHead - 2);
        if (paragraph && !plain) {
          const mainBoxes = boxesOf(hit);
          const para = paragraphOf(allBoxes.filter((b) => b.y + b.h / 2 >= within.top - 2 && b.y + b.h / 2 <= within.bottom + 2), mainBoxes, MAX_LINES);
          if (para) {
            within.top = Math.max(within.top, para.top);
            within.bottom = Math.min(within.bottom, para.bottom);
          }
        }
        const { left, top, width, height } = pageWindow(allBoxes, boxes, W, H, ratio, within);
        const png = canvas.toBuffer("image/png");
        const jpeg = await sharp(png).extract({ left, top, width, height }).jpeg({ quality: 88 }).toBuffer();
        page.cleanup();
        return { jpeg, width, height, page: p };
      }
    } finally {
      await doc.destroy().catch(() => {});
    }
  }
  return null;
}


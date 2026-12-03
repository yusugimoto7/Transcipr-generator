// Reading the entries of an official "updates" page (lib/watch/pages.js). No model and no HTML
// library: these pages are plain lists, and what matters is each entry's own date, so that only
// what was published in the last days can ever become a card.
//
// Two shapes cover the pages the team watches:
//   rows      a list or table whose rows are a link and a date (IRCC notices, program delivery
//             updates): the entry is the link, the page it points to is its text
//   sections  a heading that starts with a date, then the update's own paragraphs (Ontario's and
//             Alberta's updates, BC PNP news): the entry is that section of the page
//   atom      a news feed's entries, optionally only those of one category (`match`): IRCC's media
//             advisories, "the Minister will make an announcement", out of its news feed
//   json      the data file a page fills its table from (IRCC's program delivery updates are not
//             in the page's own HTML): a list of { title, link, date }

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// "December 2023" is a month and a year, not December 20: the day may not run on into more digits.
const DATE_SRC = `\\b(${MONTHS.join("|")})\\s+(\\d{1,2})(?!\\d)(?:(?:st|nd|rd|th)?,?\\s*(20\\d\\d))?`;

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç" };
function decode(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d) || 32))
    .replace(/&([a-z]+);/gi, (m, n) => (NAMED[n.toLowerCase()] !== undefined ? NAMED[n.toLowerCase()] : m));
}

export function textOf(html) {
  return decode(
    String(html || "")
      .replace(/<(br|\/p|\/li|\/tr|\/h[1-6]|\/div|\/td|\/th)\b[^>]*>/gi, " \n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
const oneLine = (s) => String(s || "").replace(/\s+/g, " ").trim();

// The page's own content: scripts, menus and the footer are not entries.
function mainOf(html) {
  const h = String(html || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|nav|header|footer|form|template)\b[\s\S]*?<\/\1>/gi, " ");
  const m = h.match(/<main\b[\s\S]*<\/main>/i);
  return m ? m[0] : h;
}

// A page's own words, for the reader that fetches a notice's page (scripts/watch.mjs).
export function pageText(html, max = 6000) {
  return textOf(mainOf(html)).slice(0, max);
}

// A date written in the text, as noon UTC of that day (the hour is not printed, and noon keeps the
// day the same in Vancouver and Toronto). `at`: "start" = the text begins with it, "end" = the last
// one written, "any" = the first. A date without a year is this page's year.
export function dateIn(text, { at = "any", year = 0 } = {}) {
  const t = String(text || "");
  const found = [];
  const re = new RegExp(DATE_SRC, "gi");
  let m;
  while ((m = re.exec(t))) {
    const y = Number(m[3]) || Number(year) || 0;
    const d = Number(m[2]);
    if (!y || d < 1 || d > 31) continue;
    found.push({ i: m.index, len: m[0].length, ms: Date.UTC(y, MONTHS.indexOf(m[1].toLowerCase()), d, 12) });
  }
  const iso = /\b(20\d\d)-(\d\d)-(\d\d)\b/g;
  while ((m = iso.exec(t))) found.push({ i: m.index, len: m[0].length, ms: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) });
  if (!found.length) return null;
  found.sort((a, b) => a.i - b.i);
  if (at === "start") return found[0].i <= 3 ? found[0] : null;
  return at === "end" ? found[found.length - 1] : found[0];
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

function absolute(href, base) {
  try {
    const u = new URL(decode(href).trim(), base);
    if (!/^https?:$/.test(u.protocol)) return "";
    // canada.ca prints some links with its publishing system's own prefix; the public address has none
    u.pathname = u.pathname.replace(/^\/content\/canadasite\//, "/");
    return u.href;
  } catch (_) {
    return "";
  }
}

function rows(main, page) {
  const out = [];
  const starts = [...main.matchAll(/<(li|tr)\b[^>]*>/gi)];
  const match = page.match ? new RegExp(page.match, "i") : null;
  for (let k = 0; k < starts.length; k++) {
    const from = starts[k].index;
    let to = k + 1 < starts.length ? starts[k + 1].index : main.length;
    const close = main.slice(from, to).search(/<\/(ul|ol|table|tbody)>/i);
    if (close >= 0) to = from + close;
    const html = main.slice(from, to);
    let link = null;
    for (const a of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const url = a[1].startsWith("#") ? "" : absolute(a[1], page.url);
      const title = oneLine(textOf(a[2]));
      if (!url || title.length < 8 || (match && !match.test(url))) continue;
      link = { url, title };
      break;
    }
    if (!link) continue;
    const text = oneLine(textOf(html));
    // a row's date must name its year: an archive row that says only "November 12" is not this year's
    const d = dateIn(text, { at: page.dateAt || "end" });
    if (!d) continue;
    out.push({ key: `${link.url}|${day(d.ms)}`, title: link.title.slice(0, 220), url: link.url, date_ms: d.ms, date: day(d.ms), text: text.slice(0, 600) });
  }
  return out;
}

function sections(main, page) {
  const out = [];
  const heads = [...main.matchAll(/<h([2-4])\b([^>]*)>([\s\S]*?)<\/h\1>/gi)];
  for (let k = 0; k < heads.length; k++) {
    const h = heads[k];
    const head = oneLine(textOf(h[3]));
    const d = dateIn(head, { at: "start", year: page.year });
    if (!d) continue;
    const from = h.index + h[0].length;
    const to = Math.min(k + 1 < heads.length ? heads[k + 1].index : main.length, from + 14000);
    const bodyHtml = main.slice(from, to);
    const body = textOf(bodyHtml);
    // "December 1: Ontario Workforce Priority Stream…" names the update itself; a heading that is
    // only a date (BC PNP) has it in bold on the first line. A date with neither is a table of
    // contents for that day, not an update.
    let title = oneLine(head.slice(d.i + d.len).replace(/^[\s:–—-]+/, ""));
    if (!title) {
      const b = bodyHtml.match(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/i);
      title = b ? oneLine(textOf(b[2])) : "";
    }
    if (title.length < 8 || body.length < 60) continue;
    const id = (h[2].match(/\bid\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
    out.push({
      key: `${day(d.ms)}|${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 90)}`,
      title: title.slice(0, 220),
      url: page.url + (id ? "#" + id : ""),
      date_ms: d.ms,
      date: day(d.ms),
      text: `${head}\n${body}`.slice(0, 5000),
      section: true,
    });
  }
  return out;
}

function fromAtom(xml, page) {
  const match = page.match ? new RegExp(page.match, "i") : null;
  const out = [];
  for (const m of String(xml || "").matchAll(/<entry\b[\s\S]*?<\/entry>/gi)) {
    const e = m[0];
    const cats = [...e.matchAll(/<category\b[^>]*\bterm\s*=\s*["']([^"']+)["']/gi)].map((c) => decode(c[1])).join(" | ");
    if (match && !match.test(cats)) continue;
    const title = oneLine(textOf(decode((e.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/^<!\[CDATA\[|\]\]>$/g, "")));
    const url = absolute((e.match(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i) || [])[1] || "", page.url);
    const ms = Date.parse((e.match(/<(?:published|updated)>([^<]+)</i) || [])[1] || "");
    if (title.length < 8 || !url || !ms) continue;
    const summary = oneLine(textOf(decode((e.match(/<(?:summary|content)\b[^>]*>([\s\S]*?)<\/(?:summary|content)>/i) || [])[1] || "")));
    out.push({ key: `${url}|${day(ms)}`, title: title.slice(0, 220), url, date_ms: ms, date: day(ms), text: `${title}. ${summary}`.slice(0, 900) });
  }
  return out.sort((a, b) => b.date_ms - a.date_ms);
}

function fromJson(text, page) {
  let d;
  try {
    d = JSON.parse(String(text || "").replace(/^\uFEFF/, ""));
  } catch (_) {
    return [];
  }
  const list = Array.isArray(d) ? d : Object.values(d || {}).find(Array.isArray) || [];
  const out = [];
  for (const o of list) {
    if (!o || typeof o !== "object") continue;
    const title = oneLine(decode(o.title || o.name || ""));
    const url = absolute(String(o.link || o.url || o.href || ""), page.url);
    const when = dateIn(String(o.dataOrder || o.date || o.published || ""), { at: "any" });
    if (title.length < 8 || !url || !when) continue;
    out.push({ key: `${url}|${day(when.ms)}`, title: title.slice(0, 220), url, date_ms: when.ms, date: day(when.ms), text: `${title} ${o.date || ""}`.trim().slice(0, 600) });
  }
  return out.sort((a, b) => b.date_ms - a.date_ms);
}

// The page's entries, in the order the page prints them. `page`: { url, mode: rows | sections |
// json | atom | auto, match (rows: only links whose address matches), dateAt, year }.
export function entriesOf(html, page) {
  const seen = new Set();
  const once = (e) => (seen.has(e.key) ? false : seen.add(e.key));
  if (page.mode === "json") return fromJson(html, page).filter(once);
  if (page.mode === "atom") return fromAtom(html, page).filter(once);
  const main = mainOf(html);
  const mode = page.mode === "rows" || page.mode === "sections" ? page.mode : "auto";
  let list = mode === "rows" ? rows(main, page) : sections(main, page);
  if (mode === "auto" && !list.length) list = rows(main, page);
  return list.filter(once);
}

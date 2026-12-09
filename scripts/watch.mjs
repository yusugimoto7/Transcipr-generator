// The reader of the official pages the app's own server cannot reach (canada.ca: see needsReader
// in lib/watch/list.js). Run by the «watch» workflow every ten minutes on GitHub's machines, which
// canada.ca answers. It takes each page's dated entries out by the same rules as the app
// (lib/watch/extract.js), fetches the page a recent entry links to, and writes watch.json; the
// workflow publishes it as the one commit of the watch-data branch, and the app's watch
// (lib/watch/pages.js) writes the cards and tells the team.
//
// Nothing to install: only the app's own dependency-free modules are imported. No model runs here.
//
//   node scripts/watch.mjs <dir>     reads <dir>/watch.json (the last run's, to keep page texts
//                                    already fetched) and writes the new one there

import fs from "node:fs";
import path from "node:path";
import { entriesOf, pageText } from "../lib/watch/extract.js";
import { loadWatchPages, needsReader } from "../lib/watch/list.js";

const dir = process.argv[2] || "watch-data";
const file = path.join(dir, "watch.json");
// Said as what it is. canada.ca leaves a request that calls itself Chrome but is not one hanging
// until it times out (the first run of this reader, Dec 3 2026), and answers a named bot at once,
// as it does the daily harvest's page reads.
const UA = "Mozilla/5.0 (compatible; SugimotoTopicBot/1.0; +https://sugimotovisa.com)";
const RECENT_MS = 5 * 24 * 3600 * 1000; // the app makes cards of the last 4 days; texts are kept a day longer
const MAX_TEXTS = 8; // linked pages fetched in one run
const KEEP = 80; // entries kept per page: the newest are at the top of every one of these pages
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, timeoutMs = 25000) {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", "Accept-Language": "en-CA,en;q=0.9" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.text();
}

function hash(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) | 0;
  return Math.abs(h).toString(36);
}

let previous = {};
try {
  previous = JSON.parse(fs.readFileSync(file, "utf8")).pages || {};
} catch (_) {}

const now = Date.now();
const pages = (await loadWatchPages()).filter((p) => needsReader(p.url));
const out = { fetched_at: new Date(now).toISOString(), pages: {} };
let texts = 0;
let failed = 0;

for (const page of pages) {
  const before = previous[page.id] || {};
  const had = new Map((before.entries || []).filter((e) => e.page_text).map((e) => [e.key, e.page_text]));
  try {
    const entries = entriesOf(await get(page.url), page).slice(0, KEEP);
    if (!entries.length) throw new Error("no dated entries found on the page");
    for (const e of entries) {
      if (!(e.date_ms >= now - RECENT_MS)) continue;
      if (had.has(e.key)) {
        e.page_text = had.get(e.key);
        continue;
      }
      if (texts >= MAX_TEXTS || /\.pdf(\?|$)/i.test(e.url)) continue;
      texts++;
      await sleep(800);
      // A page that does not answer now is asked again at the next run; the app waits for its text
      // three reads and then lists the entry with its headline alone.
      e.page_text = await get(e.url).then((h) => pageText(h)).catch(() => "");
      if (!e.page_text) delete e.page_text;
    }
    out.pages[page.id] = { ok: true, name: page.name, url: page.url, read_at: out.fetched_at, hash: hash(entries.map((e) => e.key + (e.page_text ? "+" : "")).join("\n")), entries };
    console.log(`${page.id}: ${entries.length} entries, newest "${entries[0].date} ${entries[0].title.slice(0, 80)}"`);
  } catch (e) {
    failed++;
    const error = String(e.message || e).slice(0, 160);
    // One failed read keeps what the last good one found, marked with when that was: a page that
    // is down for ten minutes must not look empty, and the app's status page says the error.
    out.pages[page.id] = before.entries && before.ok_at ? { ...before, ok: true, stale_error: error } : { ok: false, name: page.name, url: page.url, error };
    console.log(`${page.id}: FAILED ${error}`);
  }
  if (out.pages[page.id].ok && !out.pages[page.id].stale_error) out.pages[page.id].ok_at = out.fetched_at;
  await sleep(800);
}

// IRCC's Express Entry rounds file, for the app's draw notifier when canada.ca refuses its server
// (lib/alerts/draws.js; Dec 9 2026 a CEC round went untold for hours). The last good copy is kept.
try {
  const d = JSON.parse(await get(`https://www.canada.ca/content/dam/ircc/documents/json/ee_rounds_123_en.json?t=${Math.floor(now / 60000)}`));
  const rounds = (d.rounds || []).slice(0, 5);
  if (!rounds.length) throw new Error("no rounds");
  out.ee_rounds = rounds;
  out.ee_at = new Date().toISOString();
  console.log(`express entry: newest round ${rounds[0].drawNumber} ${rounds[0].drawDateFull || ""}`);
} catch (e) {
  const before = (() => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { return {}; } })();
  if (before.ee_rounds) Object.assign(out, { ee_rounds: before.ee_rounds, ee_at: before.ee_at });
  console.log(`express entry: FAILED ${String(e.message || e).slice(0, 120)}`);
}

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(file, JSON.stringify(out));
console.log(`${pages.length} pages, ${failed} failed, ${texts} linked pages fetched`);
// Every page failing is the one case worth a red run: the site is refusing this machine too.
if (pages.length && failed === pages.length) process.exit(1);

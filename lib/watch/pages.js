// The official-pages watch (Hamed, Dec 3 2026: «شروع کن», after the study of who finds immigration
// news first). The accounts that are first (Kubeir Kamal, CIC News) are first because they look at
// the places news comes out of: IRCC's notices and program delivery updates, and the provinces'
// own update pages. A fee increase stood on IRCC's site two days before any outlet wrote about it.
// The app followed the outlets, so it heard everything second hand, a median 4.5 hours after them.
//
// Every WATCH_MINUTES (default 5; started by the social lane's clock and the keep-awake call) each
// page is read and its entries taken out by rule (extract.js). An entry not seen before, dated
// within the last days, is grounded on its own text (a province's update) or on the page it links
// to (a notice), written as a card and put in front of the deck like a social-lane card, and the
// team gets a notification at once (alert.js). The first read of a page only remembers what is
// there, except what the page dates within the last three days (two at most, no notification).
//
// What was seen and the cards are kept on editing-data (watch/pages.json). Pages come from the
// Sources sheet (section News, type watch; `subject` = rows | sections) once it lists any, else
// from PAGES in list.js. canada.ca does not answer the app's server, so its pages are read on
// GitHub's machines (scripts/watch.mjs, workflow «watch», every ten minutes, to the watch-data
// branch) and taken from there. A page that fails is said on /api/watch and never stops the others.

import { entriesOf } from "./extract.js";
import { deskPick, deskSend } from "../alerts/desk.js";
import { fetchArticleText, isReadableText } from "../news.js";
import { isDrawCard } from "../candidates.js";
import { officialCardsPrompt, parseTopics } from "../prompts.js";
import { glossaryBlock } from "../glossary.js";
import { openaiEnabled, openaiRewrite } from "../openai.js";
import { callClaude } from "../anthropic.js";
import { cleanText } from "../clean-text.js";
import { loadWatchPages, watchPages, watchFromSheet, needsReader, READER_URL } from "./list.js";

const STORE_PATH = "watch/pages.json";
const FRESH_MS = 4 * 24 * 3600 * 1000; // an entry the page dates older than this is not news
const SEED_MS = 3 * 24 * 3600 * 1000;
const LOOK_MS = 60 * 24 * 3600 * 1000;
const KEEP_CARDS_MS = 14 * 24 * 3600 * 1000;
const MAX_CARDS_KEPT = 80;
const MAX_SEEN_PER_PAGE = 500;
const PER_PAGE = 3; // new entries of one page handled per read; a page that changed its layout cannot flood the deck
const WRITE_BATCH = 3;
const MAX_TRIES = 3;

const S =
  globalThis.__sugimotoWatch ||
  (globalThis.__sugimotoWatch = { pages: {}, cards: [], loaded: false, loading: null, polling: null, sha: null, lastPoll: 0, lastError: "", day: "", made: 0, tries: {}, log: [] });

const quiet = S.quiet || (S.quiet = new Set());
const num = (name, dflt) => Number(process.env[name]) || dflt;
const today = () => new Date().toISOString().slice(0, 10);

export function watchEnabled() {
  return process.env.OFFICIAL_WATCH !== "off" && (openaiEnabled() || !!process.env.ANTHROPIC_API_KEY);
}

async function rewrite(prompt, maxTokens) {
  if (openaiEnabled()) {
    try {
      return await openaiRewrite(prompt);
    } catch (e) {
      if (!process.env.ANTHROPIC_API_KEY) throw e;
    }
  }
  return callClaude([{ role: "user", content: prompt }], false, maxTokens);
}

// ── durable state (editing-data branch) ───────────────────────────────────────
async function store() {
  try {
    const m = await import("../editing/store.js");
    return m.storeConfigured() ? m : null;
  } catch (_) {
    return null;
  }
}

function pageState(id) {
  return S.pages[id] || (S.pages[id] = { seen: new Map(), etag: "", modified: "", seeded: 0, last: null });
}

async function load() {
  if (S.loaded) return;
  if (!S.loading) {
    S.loading = (async () => {
      const st = await store();
      if (st) {
        try {
          const cur = await st.get(STORE_PATH);
          if (cur && cur.data) {
            S.sha = cur.sha;
            for (const [id, p] of Object.entries(cur.data.pages || {})) {
              const ps = pageState(id);
              ps.seeded = p.seeded || 0;
              for (const [k, ts, why] of p.seen || []) ps.seen.set(k, { ts, why });
            }
            S.cards = (cur.data.cards || []).filter((c) => c && c.title_fa);
          }
        } catch (e) {
          console.log("[watch] state not read:", String(e.message || e));
        }
      }
      S.loaded = true;
    })().finally(() => (S.loading = null));
  }
  await S.loading;
}

async function persist() {
  const st = await store();
  if (!st) return;
  const out = {};
  for (const [id, p] of Object.entries(S.pages)) {
    out[id] = {
      seeded: p.seeded || 0,
      seen: [...p.seen.entries()].sort((a, b) => b[1].ts - a[1].ts).slice(0, MAX_SEEN_PER_PAGE).map(([k, v]) => [k, v.ts, v.why || ""]),
    };
  }
  const data = { updated: new Date().toISOString(), pages: out, cards: S.cards.slice(0, MAX_CARDS_KEPT) };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await st.put(STORE_PATH, data, S.sha, "app: official pages watch");
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      return;
    } catch (e) {
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      if (attempt) console.log("[watch] state not saved:", String(e.message || e));
    }
  }
}

// ── reading a page ────────────────────────────────────────────────────────────
// Asked under the app's own name (canada.ca leaves a request that pretends to be a browser hanging),
// and only "has it changed?" when the page was read before: most reads are a 304 with no page
// sent, which keeps ten-minute reads light on the government's sites.
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; SugimotoTopicBot/1.0; +https://sugimotovisa.com)",
  Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-CA,en;q=0.9",
};

async function fetchPage(url, ps) {
  const headers = { ...HEADERS };
  if (ps.etag) headers["If-None-Match"] = ps.etag;
  else if (ps.modified) headers["If-Modified-Since"] = ps.modified;
  const res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (res.status === 304) return { unchanged: true };
  if (!res.ok) throw new Error("HTTP " + res.status);
  const html = await res.text();
  return { html, etag: res.headers.get("etag") || "", modified: res.headers.get("last-modified") || "" };
}

// A page the server cannot reach (canada.ca, see needsReader): its entries as the reader on
// GitHub's machines last took them out (scripts/watch.mjs, every ten minutes), each recent one
// with the text of the page it links to. One download serves every such page of a read; a file
// the reader has not renewed for an hour is said, since a silent reader looks like a quiet day.
const READER_STALE_MS = 60 * 60 * 1000;
async function fromReader(page, ps, reader, nowMs) {
  if (!reader.file) {
    // raw.githubusercontent.com keeps a copy for minutes; a new address every read gets the new file
    const res = await fetch(`${READER_URL}?t=${Math.floor(nowMs / 60000)}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error("the reader's file: HTTP " + res.status);
    reader.file = await res.json();
  }
  const at = Date.parse(reader.file.fetched_at || 0) || 0;
  if (nowMs - at > READER_STALE_MS) throw new Error(`the reader on GitHub last ran ${at ? new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "never"}`);
  const p = (reader.file.pages || {})[page.id];
  if (!p) throw new Error("the reader on GitHub does not read this page yet");
  if (!p.ok) throw new Error("the reader on GitHub: " + String(p.error || "failed").slice(0, 90));
  // the reader keeps a page's last good read through a failure; after an hour of failures it is said
  if (p.stale_error && nowMs - (Date.parse(p.ok_at || 0) || 0) > READER_STALE_MS) throw new Error("the reader on GitHub: " + String(p.stale_error).slice(0, 90));
  if (ps.readerHash === p.hash && ps.last && ps.last.ok && !ps.retry0) return { unchanged: true };
  ps.readerHash = p.hash;
  return { entries: p.entries || [], etag: "", modified: "" };
}

// Directly, or for a canada.ca page that did not answer, from the reader. A site that failed is
// not asked directly again for six hours: a hanging request costs the whole read twenty seconds.
const DIRECT_PAUSE_MS = 6 * 60 * 60 * 1000;
async function readPage(page, ps, reader, nowMs) {
  if (!needsReader(page.url)) return fetchPage(page.url, ps);
  const paused = S.directFailed && nowMs - S.directFailed < DIRECT_PAUSE_MS;
  if (!paused) {
    try {
      const r = await fetchPage(page.url, ps);
      ps.via = "direct";
      return r;
    } catch (e) {
      S.directFailed = nowMs;
      console.log(`[watch] ${page.id} not read directly (${String(e.message || e).slice(0, 80)}): taking the reader's copy`);
    }
  }
  ps.via = "github";
  ps.etag = ps.modified = "";
  return fromReader(page, ps, reader, nowMs);
}

// What the entry says: its own section of the page, or the page it links to. Never its title alone.
async function ground(page, e) {
  const parts = [];
  if (e.section && e.text) parts.push(`[The update as published on ${page.name}]\n${e.text}`);
  if (!e.section && e.page_text) parts.push(`[The page as published: ${e.url}]\n${String(e.page_text).slice(0, 6000)}`);
  else if (!e.section && e.url) {
    const t = await fetchArticleText(e.url, { timeoutMs: 15000, maxChars: 6000 }).catch(() => "");
    if (t && isReadableText(t)) parts.push(`[The page as published: ${e.url}]\n${t}`);
  }
  return parts.join("\n\n");
}

function toCard(page, e, w, text, nowMs) {
  const title_fa = cleanText(String(w.title_fa || "")).trim();
  if (!title_fa) return null;
  return {
    title_fa,
    title_en: cleanText(String(w.title_en || e.title || "")).trim().slice(0, 160),
    field: w.field || "Policy",
    page: w.page === "EU" ? "EU" : "CA",
    why_now: cleanText(String(w.why_now || "")).trim(),
    date: e.date || today(),
    source_url: e.url,
    source_name: page.name,
    source_title: e.title,
    // A section of a long updates page is kept whole: the page itself holds every other update too,
    // so later steps write from these words (mainSourceText in lib/grounding.js).
    snippet: (e.section ? e.text : text).slice(0, e.section || e.page_text ? 4000 : 1500),
    grounding: "full",
    score: Math.min(98, Math.max(70, Number(w.score) || 85)),
    official: true,
    watch: page.id,
    // "the Minister will announce…": a heads-up to prepare for, not yet a story to write
    ...(page.advisory ? { advisory: true } : {}),
    ...(e.section ? { section: true } : {}),
    // its page cannot be read from the server again: later steps write from the words kept here
    ...(e.page_text ? { held: true } : {}),
    lane: true,
    // among its own date's news when the page dated it days ago, at the top when it is today's
    found_at: Math.min(nowMs, (e.date_ms || nowMs) + 2 * 24 * 3600 * 1000),
    _ts: nowMs,
  };
}

// A notice whose page could not be read: the headline as the page prints it, marked headline only.
// No model sees it, so nothing is added to it.
function bareCard(page, e, nowMs) {
  return {
    title_fa: e.title,
    title_en: e.title,
    field: "Policy",
    page: "CA",
    why_now: "",
    date: e.date || today(),
    source_url: e.url,
    source_name: page.name,
    source_title: e.title,
    snippet: e.text || "",
    grounding: "headline",
    score: 80,
    official: true,
    watch: page.id,
    lane: true,
    found_at: Math.min(nowMs, (e.date_ms || nowMs) + 2 * 24 * 3600 * 1000),
    _ts: nowMs,
  };
}

function keep(card) {
  S.cards = [card, ...S.cards.filter((c) => c.source_url !== card.source_url || c.title_fa !== card.title_fa)].slice(0, MAX_CARDS_KEPT);
  S.made++;
}

async function writeCards(batch, log, nowMs) {
  const items = batch.map(({ page, e, text }) => ({ source_name: page.name, published: e.date, title: e.title, groundText: text, advisory: !!page.advisory }));
  let written = [];
  try {
    written = parseTopics(await rewrite(officialCardsPrompt(items, today()) + (await glossaryBlock("fa")), 1800)) || [];
  } catch (err) {
    S.lastError = "write: " + String(err.message || err);
    console.log("[watch] write failed:", S.lastError);
  }
  const done = new Set();
  const alerts = [];
  for (const w of written) {
    const i = Number(w.id);
    if (!Number.isInteger(i) || !batch[i] || done.has(i)) continue;
    done.add(i);
    const { page, e, text, seed } = batch[i];
    const ps = pageState(page.id);
    let why = w.skip ? "model: " + String(w.reason || "not for the audience").slice(0, 80) : "";
    const card = why ? null : toCard(page, e, w, text, nowMs);
    if (!why && !card) why = "model: no title";
    if (!why && isDrawCard(card)) why = "draw result";
    ps.seen.set(e.key, { ts: nowMs, why: why || "card" });
    if (why) {
      log.skipped[why.split(":")[0]] = (log.skipped[why.split(":")[0]] || 0) + 1;
      continue;
    }
    keep(card);
    log.made++;
    log.titles.push(card.title_fa);
    if (!seed) alerts.push({ card, where: page.name });
  }
  // Not answered for (or the write failed): asked again at the next read, three times at most.
  for (let i = 0; i < batch.length; i++) {
    if (done.has(i)) continue;
    const { page, e } = batch[i];
    const n = (S.tries[e.key] = (S.tries[e.key] || 0) + 1);
    if (n >= MAX_TRIES) pageState(page.id).seen.set(e.key, { ts: nowMs, why: "not written" });
    else pageState(page.id).retry = true;
    log.unanswered++;
  }
  return alerts;
}

export async function pollWatch({ reason = "clock", force = false } = {}) {
  if (!watchEnabled()) return watchStatus();
  if (S.polling) return S.polling;
  const every = Math.max(3, num("WATCH_MINUTES", 5)) * 60 * 1000;
  if (!force && S.lastPoll && Date.now() - S.lastPoll < every - 30 * 1000) return watchStatus();
  S.polling = (async () => {
    const nowMs = Date.now();
    const log = { at: new Date(nowMs).toISOString(), reason, pages: 0, changed: 0, fresh: 0, made: 0, unanswered: 0, skipped: {}, titles: [] };
    let dirty = false;
    try {
      await load();
      if (S.day !== today()) Object.assign(S, { day: today(), made: 0 });
      const queue = [];
      const reader = { file: null };
      for (const page of await loadWatchPages()) {
        const ps = pageState(page.id);
        ps.retry0 = !!ps.retry;
        ps.retry = false;
        log.pages++;
        let r;
        try {
          r = await readPage(page, ps, reader, nowMs);
        } catch (e) {
          ps.last = { at: nowMs, ok: false, error: String(e.message || e).slice(0, 120), name: page.name, url: page.url };
          continue;
        }
        if (r.unchanged) {
          ps.last = { ...(ps.last || {}), at: nowMs, ok: true, unchanged: true, name: page.name, url: page.url };
          continue;
        }
        log.changed++;
        const entries = r.entries || entriesOf(r.html, page);
        ps.last = { at: nowMs, ok: true, entries: entries.length, newest: entries[0] ? `${entries[0].date} ${entries[0].title}`.slice(0, 140) : "", name: page.name, url: page.url };
        // No entries where there were some: the page changed its layout, or sent an error page with
        // a 200. Nothing is remembered from such a read, and it is said on the status page.
        if (!entries.length) {
          ps.last.error = "no dated entries found on the page";
          continue;
        }
        // A page lists years of entries (IRCC's updates file holds 1,400). Only the last two months
        // are looked at and remembered; nothing older can be news, and the memory stays small.
        const fresh = entries.filter((e) => e.date_ms >= nowMs - LOOK_MS && !ps.seen.has(e.key));
        const seed = !ps.seeded;
        const room = Math.max(0, num("WATCH_MAX_PER_DAY", 20) - S.made - queue.length);
        const take = fresh.filter((e) => e.date_ms >= nowMs - (seed ? SEED_MS : FRESH_MS) && e.date_ms <= nowMs + 36 * 3600 * 1000).slice(0, Math.min(seed ? 2 : PER_PAGE, room));
        for (const e of fresh) {
          if (take.includes(e)) continue;
          ps.seen.set(e.key, { ts: nowMs, why: seed ? "seed" : "old" });
          dirty = true;
        }
        if (seed) {
          ps.seeded = nowMs;
          dirty = true;
          console.log(`[watch] first read of ${page.id}: ${entries.length} entries, newest "${ps.last.newest}"`);
        }
        log.fresh += take.length;
        // What a first read takes is days old already: a card, but no notification, also when its
        // writing has to be tried again at a later read.
        if (seed) for (const e of take) quiet.add(e.key);
        for (const e of take) queue.push({ page, e, seed: quiet.has(e.key) });
        ps.etag = r.etag;
        ps.modified = r.modified;
      }
      const ready = [];
      const alerts = [];
      for (const q of queue) {
        const text = await ground(q.page, q.e);
        if (text.length < 200) {
          const card = bareCard(q.page, q.e, nowMs);
          pageState(q.page.id).seen.set(q.e.key, { ts: nowMs, why: "headline only" });
          keep(card);
          log.made++;
          log.skipped["page not read"] = (log.skipped["page not read"] || 0) + 1;
          if (!q.seed) alerts.push({ card, where: q.page.name });
          continue;
        }
        ready.push({ ...q, text });
      }
      for (let i = 0; i < ready.length; i += WRITE_BATCH) alerts.push(...(await writeCards(ready.slice(i, i + WRITE_BATCH), log, nowMs)));
      // A page with an entry still to be written is asked for whole again next time.
      for (const ps of Object.values(S.pages)) if (ps.retry) ps.etag = ps.modified = "";
      S.cards = S.cards.filter((c) => (c._ts || 0) >= nowMs - KEEP_CARDS_MS);
      // The urgent desk decides which of the new cards the team is told about now (an official
      // page also prints routine wording changes); its mark is saved with the card.
      const tell = await deskPick(alerts.map((a) => a.card), { kind: "official" }).catch(() => []);
      if (dirty || queue.length) await persist();
      // Told only after the state is saved, so a restart in between cannot tell the team twice.
      await deskSend(tell).catch((e) => console.log("[watch] alert failed:", String(e.message || e)));
      if (log.made || !/^write:/.test(S.lastError)) S.lastError = "";
    } catch (e) {
      S.lastError = String(e.message || e);
      console.log("[watch] read failed:", S.lastError);
    }
    S.lastPoll = Date.now();
    S.log = [log, ...S.log].slice(0, 40);
    const bad = Object.entries(S.pages).filter(([, p]) => p.last && (!p.last.ok || p.last.error)).map(([id, p]) => `${id}: ${p.last.error}`);
    if (log.fresh || log.made || (bad.length && (!S.saidBad || nowMs - S.saidBad > 60 * 60 * 1000))) {
      if (bad.length) S.saidBad = nowMs;
      console.log("[watch]", JSON.stringify({ ...log, titles: undefined, bad }));
    }
    return watchStatus();
  })().finally(() => (S.polling = null));
  return S.polling;
}

// The watch's cards for the deck, newest first; after a restart they are on the store until read.
export function watchCards() {
  if (!S.loaded && !S.loading) load().catch(() => {});
  return S.cards;
}
export async function watchReady() {
  if (!watchEnabled()) return;
  await load().catch(() => {});
}

export function watchStatus() {
  return {
    enabled: watchEnabled(),
    every_minutes: Math.max(3, num("WATCH_MINUTES", 5)),
    from_sheet: watchFromSheet(),
    last_poll: S.lastPoll ? new Date(S.lastPoll).toISOString() : "",
    polling: !!S.polling,
    error: S.lastError,
    today: { date: S.day, cards: S.made },
    cards: S.cards.length,
    pages: watchPages().map((p) => {
      const ps = S.pages[p.id] || {};
      const l = ps.last || null;
      return { id: p.id, name: p.name, url: p.url, mode: p.mode, via: ps.via || "direct", seen: ps.seen ? ps.seen.size : 0, first_read: ps.seeded ? new Date(ps.seeded).toISOString() : "", last: l ? { ...l, at: new Date(l.at).toISOString() } : null };
    }),
    log: S.log,
  };
}

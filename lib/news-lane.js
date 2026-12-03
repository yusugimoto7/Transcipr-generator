// The news lane (Hamed, Dec 3 2026: «بررسی وبسایت‌ها هر ۵ دقیقه انجام بشه و موکول به باز کردن اپ
// نباشه»). The outlets' feeds (CIC News, Immigration.ca, IRCC's news releases, the Gazette…) were
// read by the two-hourly harvest and by a run started when someone opened the app, so a report
// reached the list hours after it was published. Every NEWS_LANE_MINUTES (default 5, on the social
// lane's clock) the same feeds are read here. A report not seen before goes to the urgent desk
// (lib/alerts/desk.js) by its headline and summary; only one the desk calls urgent and new is read
// in full and written as a card now, in front of the deck, with a notification. Everything else is
// left to the regular run, which chooses and writes as it always did: this lane adds speed for the
// few reports that need it, not a second copy of the news list.
//
// Google News searches are not read here (the harvest reads them from GitHub's machines: Google
// rate-limits a single host, and it must not be the app's own), nor the court feed (court cases are
// the Lexbase tab's) nor the accounts and videos the social lane already reads.

import { allFeeds, fetchFeedItems, fetchArticleText, isReadableText } from "./news.js";
import { loadSources } from "./sources.js";
import { relevance, isDrawResult, isDrawCard } from "./candidates.js";
import { officialCardsPrompt, parseTopics } from "./prompts.js";
import { glossaryBlock } from "./glossary.js";
import { openaiEnabled, openaiRewrite } from "./openai.js";
import { callClaude } from "./anthropic.js";
import { cleanText } from "./clean-text.js";
import { deskJudge, deskSend } from "./alerts/desk.js";

const STORE_PATH = "news/lane.json";
const NEW_MS = 6 * 3600 * 1000; // a report older than this was not just published
const KEEP_CARDS_MS = 7 * 24 * 3600 * 1000;
const MAX_CARDS_KEPT = 60;
const MAX_SEEN_KEPT = 1500;
const PER_POLL = 12; // reports judged per read
const WRITE_PER_POLL = 3;

const S =
  globalThis.__sugimotoNewsLane ||
  (globalThis.__sugimotoNewsLane = { cards: [], seen: new Map(), known: new Set(), loaded: false, loading: null, polling: null, sha: null, lastPoll: 0, lastError: "", day: "", made: 0, feeds: [], log: [] });

const num = (name, dflt) => Number(process.env[name]) || dflt;
const today = () => new Date().toISOString().slice(0, 10);

export function newsLaneEnabled() {
  return process.env.NEWS_LANE !== "off" && (openaiEnabled() || !!process.env.ANTHROPIC_API_KEY);
}

function feeds() {
  return allFeeds().filter((f) => f.name !== "Social" && f.name !== "YouTube" && !/news\.google\.|canlii\.org|youtube\.com/i.test(String(f.url || "")));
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

async function store() {
  try {
    const m = await import("./editing/store.js");
    return m.storeConfigured() ? m : null;
  } catch (_) {
    return null;
  }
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
            for (const u of cur.data.feeds || []) S.known.add(u);
            for (const [k, ts, why] of cur.data.seen || []) S.seen.set(k, { ts, why });
            S.cards = (cur.data.cards || []).filter((c) => c && c.title_fa);
          }
        } catch (e) {
          console.log("[news lane] state not read:", String(e.message || e));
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
  const seen = [...S.seen.entries()].sort((a, b) => b[1].ts - a[1].ts).slice(0, MAX_SEEN_KEPT).map(([k, v]) => [k, v.ts, v.why || ""]);
  const data = { updated: new Date().toISOString(), feeds: [...S.known], seen, cards: S.cards.slice(0, MAX_CARDS_KEPT) };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await st.put(STORE_PATH, data, S.sha, "app: news lane");
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      return;
    } catch (e) {
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      if (attempt) console.log("[news lane] state not saved:", String(e.message || e));
    }
  }
}

function toCard(it, w, text, nowMs) {
  const title_fa = cleanText(String(w.title_fa || "")).trim();
  if (!title_fa) return null;
  return {
    title_fa,
    title_en: cleanText(String(w.title_en || it.title || "")).trim().slice(0, 160),
    field: w.field || "Policy",
    page: w.page === "EU" ? "EU" : "CA",
    why_now: cleanText(String(w.why_now || "")).trim(),
    date: it.published ? it.published.slice(0, 10) : today(),
    source_url: it.source_url,
    source_name: it.source_name,
    source_title: it.title || "",
    snippet: text.slice(0, 1500),
    grounding: "full",
    score: Math.min(98, Math.max(75, Number(w.score) || 88)),
    lane: true,
    found_at: nowMs,
    _ts: nowMs,
  };
}

export async function pollNewsLane({ reason = "clock", force = false } = {}) {
  if (!newsLaneEnabled()) return newsLaneStatus();
  if (S.polling) return S.polling;
  const every = Math.max(3, num("NEWS_LANE_MINUTES", 5)) * 60 * 1000;
  if (!force && S.lastPoll && Date.now() - S.lastPoll < every - 30 * 1000) return newsLaneStatus();
  S.polling = (async () => {
    const nowMs = Date.now();
    const log = { at: new Date(nowMs).toISOString(), reason, items: 0, fresh: 0, urgent: 0, made: 0, skipped: {}, titles: [] };
    const note = (why, n = 1) => (log.skipped[why] = (log.skipped[why] || 0) + n);
    try {
      await load();
      await loadSources().catch(() => {});
      if (S.day !== today()) Object.assign(S, { day: today(), made: 0 });
      // Each feed by itself: the first time a feed answers, what it holds is only remembered, since
      // none of it was "just published". (One first read for all feeds was not enough: on the first
      // day a feed that timed out during it answered four minutes later, and a report from that
      // morning went out as news of the minute.)
      const list = feeds();
      const results = await Promise.all(list.map((f) => fetchFeedItems({ maxAgeDays: 2, nowMs, feeds: [f] }).catch(() => null)));
      const all = new Map();
      let learned = 0;
      S.feeds = [];
      results.forEach((r, i) => {
        const f = list[i];
        const fs = r && r.feedStatus && r.feedStatus[0];
        S.feeds.push({ name: (fs && fs.name) || f.name, ok: !!(fs && fs.ok), count: (fs && fs.count) || 0, error: fs ? fs.error || "" : "not read" });
        if (!fs || !fs.ok) return;
        if (!S.known.has(f.url)) {
          for (const it of r.items) if (!S.seen.has(it.key)) S.seen.set(it.key, { ts: nowMs, why: "seed" });
          S.known.add(f.url);
          learned++;
          return;
        }
        for (const it of r.items) if (!all.has(it.key)) all.set(it.key, it);
      });
      if (learned) console.log(`[news lane] first read of ${learned} feed(s): what they hold is remembered, not news`);
      const items = [...all.values()].filter((it) => it.published_ms && it.published_ms >= nowMs - NEW_MS && it.published_ms <= nowMs + 3600 * 1000);
      log.items = items.length;
      const fresh = items.filter((it) => !S.seen.has(it.key)).sort((a, b) => b.published_ms - a.published_ms);
      log.fresh = fresh.length;
      const take = [];
      for (const it of fresh.slice(0, PER_POLL)) {
        const why = isDrawResult(it) ? "draw result" : relevance(it) === 0 ? "off-topic" : "";
        if (why) {
          S.seen.set(it.key, { ts: nowMs, why });
          note(why);
        } else take.push(it);
      }
      let tell = [];
      if (take.length) {
        console.log(`[news lane] ${take.length} new reports to the desk`);
        // Each report is read before it is judged: its opening says when the thing it reports
        // happened, and an outlet writing today about last week's draw is not first-hand.
        const texts = await Promise.all(take.map((it) => fetchArticleText(it.source_url, { timeoutMs: 15000, maxChars: 5000 }).catch(() => "")));
        const verdicts = await deskJudge(take.map((it, i) => ({ headline: it.title, url: it.source_url, summary: `published ${String(it.published || "").slice(0, 16)} · ${String(texts[i] || it.snippet || "").replace(/\s+/g, " ").slice(0, 1100)}`, source: it.source_name, kind: /canada\.ca|gc\.ca|gazette/i.test(it.source_url) ? "official" : "outlet" })));
        const urgent = [];
        take.forEach((it, i) => {
          const v = verdicts[i];
          if (v.urgent && !v.same && urgent.length < WRITE_PER_POLL && S.made + urgent.length < num("NEWS_LANE_MAX_PER_DAY", 12)) urgent.push(it);
          else {
            // Left to the regular run, which reads the same feeds and chooses among them.
            S.seen.set(it.key, { ts: nowMs, why: v.same ? "already told" : v.urgent ? "over the limit" : "not urgent" });
            note(v.same ? "already told" : v.urgent ? "over the limit" : "not urgent");
          }
        });
        log.urgent = urgent.length;
        const ready = [];
        for (const it of urgent) {
          const text = texts[take.indexOf(it)] || "";
          // Never from the headline: a report whose page cannot be read is left to the regular run.
          if (!text || !isReadableText(text) || text.length < 400) {
            S.seen.set(it.key, { ts: nowMs, why: "page not read" });
            note("page not read");
            continue;
          }
          ready.push({ it, text });
        }
        if (ready.length) {
          let written = [];
          try {
            const items2 = ready.map(({ it, text }) => ({ source_name: it.source_name, published: it.published ? it.published.slice(0, 10) : "", title: it.title, groundText: text }));
            written = parseTopics(await rewrite(officialCardsPrompt(items2, today(), { news: true }) + (await glossaryBlock("fa")), 1800)) || [];
          } catch (e) {
            S.lastError = "write: " + String(e.message || e);
            console.log("[news lane] write failed:", S.lastError);
          }
          const done = new Set();
          for (const w of written) {
            const i = Number(w.id);
            if (!Number.isInteger(i) || !ready[i] || done.has(i)) continue;
            done.add(i);
            const { it, text } = ready[i];
            const card = w.skip ? null : toCard(it, w, text, nowMs);
            const why = w.skip ? "model: skipped" : !card ? "model: no title" : isDrawCard(card) ? "draw result" : "";
            S.seen.set(it.key, { ts: nowMs, why: why || "card" });
            if (why) {
              note(why.split(":")[0]);
              continue;
            }
            card.urgent = true;
            S.cards = [card, ...S.cards.filter((c) => c.source_url !== card.source_url)].slice(0, MAX_CARDS_KEPT);
            S.made++;
            log.made++;
            log.titles.push(card.title_fa);
            tell.push(card);
          }
          // not answered for: asked again at the next read (it is still unseen)
        }
      }
      S.cards = S.cards.filter((c) => (c._ts || 0) >= nowMs - KEEP_CARDS_MS);
      if (learned || take.length || Object.keys(log.skipped).length) await persist();
      await deskSend(tell).catch((e) => console.log("[news lane] alert failed:", String(e.message || e)));
      if (log.made || !/^write:/.test(S.lastError)) S.lastError = "";
    } catch (e) {
      S.lastError = String(e.message || e);
      console.log("[news lane] read failed:", S.lastError);
    }
    S.lastPoll = Date.now();
    S.log = [log, ...S.log].slice(0, 40);
    if (log.fresh || log.made) console.log("[news lane]", JSON.stringify({ ...log, titles: undefined }));
    return newsLaneStatus();
  })().finally(() => (S.polling = null));
  return S.polling;
}

export function newsLaneCards() {
  if (!S.loaded && !S.loading) load().catch(() => {});
  return S.cards;
}
export async function newsLaneReady() {
  if (!newsLaneEnabled()) return;
  await load().catch(() => {});
}

export function newsLaneStatus() {
  return {
    enabled: newsLaneEnabled(),
    every_minutes: Math.max(3, num("NEWS_LANE_MINUTES", 5)),
    last_poll: S.lastPoll ? new Date(S.lastPoll).toISOString() : "",
    polling: !!S.polling,
    error: S.lastError,
    today: { date: S.day, cards: S.made },
    cards: S.cards.length,
    seen: S.seen.size,
    feeds: S.feeds,
    log: S.log,
  };
}

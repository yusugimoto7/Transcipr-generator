// The urgent desk (Hamed, Dec 3 2026: «خبرهای مهم و ارجنت و دست اول که تا الان کسی کار نکرده
// برای من روی گوشی نوتیفیکیشن بیاد», without the app being opened). Every lane that reads sources
// on the server's own clock — the official pages (lib/watch/pages.js), the followed accounts
// (lib/social/lane.js), the outlets' feeds (lib/news-lane.js), the labelled mail (lib/mail-lane.js)
// — hands what it just found to this desk. One small model call decides, for the whole batch,
// which items are urgent (something changed for applicants, now) and whether the team was already
// told about the same story from another source in the last three days. Only an urgent story told
// for the first time becomes a notification; the rest are cards in the list like any other.
//
// The desk only classifies and sends. It writes nothing a person reads except the notification,
// whose words are the card's own title, so it is never a source of facts. What was sent is kept on
// editing-data (alerts/desk.json), so a restart neither repeats an alert nor forgets a story.

import { urgentDeskPrompt, parseTopics } from "../prompts.js";
import { openaiEnabled, openaiRewrite } from "../openai.js";
import { callClaude } from "../anthropic.js";
import { keyOf } from "../workspace.js";

const STORE_PATH = "alerts/desk.json";
const TOLD_MS = 72 * 3600 * 1000; // how long a story counts as already told
const MAX_KEPT = 80;

const S = globalThis.__sugimotoDesk || (globalThis.__sugimotoDesk = { sent: [], loaded: false, loading: null, sha: null, day: "", count: 0, lastError: "", log: [] });

const num = (name, dflt) => Number(process.env[name]) || dflt;
const today = () => new Date().toISOString().slice(0, 10);

export function deskEnabled() {
  return process.env.URGENT_ALERTS !== "off" && (openaiEnabled() || !!process.env.ANTHROPIC_API_KEY);
}

async function store() {
  try {
    const m = await import("../editing/store.js");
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
            S.sent = cur.data.sent || [];
          }
        } catch (e) {
          console.log("[desk] state not read:", String(e.message || e));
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
  const data = { updated: new Date().toISOString(), sent: S.sent.slice(0, MAX_KEPT) };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await st.put(STORE_PATH, data, S.sha, "app: urgent desk");
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      return;
    } catch (e) {
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      if (attempt) console.log("[desk] state not saved:", String(e.message || e));
    }
  }
}

async function ask(prompt) {
  if (openaiEnabled()) {
    try {
      return await openaiRewrite(prompt);
    } catch (e) {
      if (!process.env.ANTHROPIC_API_KEY) throw e;
    }
  }
  return callClaude([{ role: "user", content: prompt }], false, 900);
}

function told(nowMs) {
  S.sent = S.sent.filter((x) => x.at >= nowMs - TOLD_MS);
  return S.sent;
}

// What the team already has, for the "is this new?" question (Hamed, Dec 3 2026, after the first
// alert: an outlet's report of Ontario draws that were three days old, «این خبر رو ۳ روزه همه جا
// کار کردن»). Not only what it was notified about: the cards the lanes hold, and everything the
// followed sources published in the last week (the harvest's pool). A story any of them carried
// days ago is not first-hand, whoever writes about it today. The items being judged are left out
// (a card just written is already in its lane's list), as is anything of the last hours, which may
// be the same news arriving from a second source at the same moment.
const KNOWN_DAYS = 7;
const KNOWN_MAX = 220;
async function known(nowMs, items) {
  const mine = new Set(items.flatMap((it) => [String(it.url || ""), String(it.headline || "").trim().toLowerCase()]).filter(Boolean));
  const out = told(nowMs).map((x) => ({ headline: x.headline, source: x.source, date: new Date(x.at).toISOString().slice(0, 10), at: x.at }));
  const add = (headline, source, at, url) => {
    const h = String(headline || "").replace(/\s+/g, " ").trim();
    if (h.length < 12 || mine.has(h.toLowerCase()) || (url && mine.has(url))) return;
    if (!(at >= nowMs - KNOWN_DAYS * 86400000)) return;
    out.push({ headline: h, source: source || "", date: new Date(at).toISOString().slice(0, 10), at });
  };
  try {
    const [w, s, n, m, c] = await Promise.all([import("../watch/pages.js"), import("../social/lane.js"), import("../news-lane.js"), import("../mail-lane.js"), import("../candidates.js")]);
    for (const card of [...w.watchCards(), ...s.laneCards(), ...n.newsLaneCards(), ...m.mailLaneCards()]) {
      if ((card._ts || 0) > nowMs - 30 * 60 * 1000) continue;
      add(card.source_title || card.title_en, card.source_name, card._ts || Date.parse(card.date || 0), card.source_url);
    }
    const pool = await c.loadHarvest().catch(() => null);
    for (const it of (pool && pool.items) || []) {
      const at = it.published_ms || Date.parse(it.first_seen || 0) || 0;
      if (at > nowMs - 3 * 3600 * 1000 || c.relevance(it) === 0) continue;
      add(it.title, it.source_name, at, it.source_url);
    }
  } catch (e) {
    console.log("[desk] what is known could not be gathered:", String(e.message || e).slice(0, 120));
  }
  const seen = new Set();
  return out
    .sort((a, b) => b.at - a.at)
    .filter((x) => (seen.has(x.headline.toLowerCase()) ? false : seen.add(x.headline.toLowerCase())))
    .slice(0, KNOWN_MAX);
}

// A story told by another notifier (the draws, lib/alerts/draws.js) is remembered here too, so a
// practitioner's post about the same draw an hour later is "already told".
export async function deskRemember({ headline, source = "", key = "" }) {
  await load();
  S.sent = [{ at: Date.now(), key: key || headline, headline: String(headline).slice(0, 200), title_fa: "", source, url: "" }, ...S.sent];
  await persist();
}

// items: [{ headline, summary, source, url, kind: "official" | "account" | "outlet" | "mail", advisory }]
// → one verdict per item: { urgent, same (the story was already told), why }. An advisory ("the
// Minister will announce…") is told whenever it is new: it is a heads-up, not a judgement call.
// When the model cannot be asked, only what an official source published counts as urgent, as it
// did before the desk existed.
export async function deskJudge(items) {
  const out = items.map(() => ({ urgent: false, same: false, why: "" }));
  if (!items.length || !deskEnabled()) return out;
  await load();
  const nowMs = Date.now();
  const before = await known(nowMs, items);
  let verdicts = null;
  try {
    verdicts = parseTopics(await ask(urgentDeskPrompt(items, before, today()))) || [];
  } catch (e) {
    S.lastError = String(e.message || e).slice(0, 200);
    console.log("[desk] not judged:", S.lastError);
  }
  if (!verdicts) return items.map((it) => ({ urgent: it.kind === "official" || !!it.advisory || !!it.marked, same: false, why: "not judged" }));
  S.lastError = "";
  for (const v of verdicts) {
    const i = Number(v.id);
    if (!Number.isInteger(i) || !out[i]) continue;
    const same = Number.isInteger(Number(v.same_as)) && v.same_as !== null && v.same_as !== "" && Number(v.same_as) >= 0 && Number(v.same_as) < before.length;
    out[i] = { urgent: !!v.urgent || !!items[i].advisory || !!items[i].marked, same, why: (items[i].marked && !v.urgent ? "marked urgent by its author; " : "") + String(v.why || "").slice(0, 120) };
  }
  // Two items of one batch about the same story (three Ontario draws of one day are three stories;
  // a notice and the tweet quoting it are one): the model marks the later one with same_batch.
  for (const v of verdicts) {
    const i = Number(v.id);
    const j = Number(v.same_batch);
    if (Number.isInteger(i) && out[i] && Number.isInteger(j) && v.same_batch !== null && v.same_batch !== "" && j >= 0 && j < i && out[j] && out[j].urgent) out[i].same = true;
  }
  return out;
}

// Cards a lane has just written: marks the ones to tell the team about (`urgent`, kept with the
// card so the list shows it) and returns them. The lane saves its own state, then calls deskSend.
// A post its own author marked urgent (Hamed, Dec 9 2026: «اگر برچسب فوری داشته باشن … بلافاصله
// باید ارجنت کنی»): the words in the caption, what the video says, or the big words on its picture.
const MARKED = /(خبر\s*)?فوری|فورى|اورژانسی|🚨|\bbreaking\b|\burgent\b|\bjust in\b/i;
export async function deskPick(cards, { kind = "account" } = {}) {
  const list = (cards || []).filter((c) => c && keyOf(c));
  if (!list.length) return [];
  const { coverWords } = await import("../image-text.js");
  const items = [];
  for (const c of list) {
    const social = !c.official && kind === "account";
    const cover = social && Array.isArray(c.images) && c.images[0] ? await coverWords(c.images[0]).catch(() => "") : "";
    const own = `${c.source_title || ""} ${String(c.snippet || "").slice(0, 1500)} ${cover}`;
    items.push({
      headline: c.source_title || c.title_en || "",
      url: c.source_url || "",
      summary: [c.date ? "dated " + c.date : "", c.title_en, String(c.snippet || "").replace(/\s+/g, " ").slice(0, 900), cover ? `WORDS ON THE POST'S PICTURE: ${cover}` : ""].filter(Boolean).join(" · "),
      source: c.source_name || "",
      kind: c.official ? "official" : kind,
      advisory: !!c.advisory,
      marked: social && MARKED.test(own),
    });
  }
  const verdicts = await deskJudge(items);
  const pick = [];
  for (let i = 0; i < list.length; i++) {
    const v = verdicts[i];
    S.log = [{ at: new Date().toISOString(), title: (list[i].source_title || list[i].title_en || "").slice(0, 110), source: list[i].source_name || "", urgent: v.urgent, same: v.same, why: v.why }, ...S.log].slice(0, 60);
    if (!v.urgent || v.same) continue;
    list[i].urgent = true;
    pick.push(list[i]);
  }
  // One line per batch in the server's log: "why was I not told?" is answered from here and /api/alerts.
  console.log(`[desk] judged ${list.length}: ${verdicts.filter((v) => v.urgent && !v.same).length} urgent and new, ${verdicts.filter((v) => v.same).length} already told`);
  return pick;
}

// Tell the team, once per story, within the day's limit (URGENT_MAX_PER_DAY, default 15: past it
// a notification is noise, and the cards are in the list all the same).
export async function deskSend(cards) {
  if (!cards || !cards.length) return 0;
  await load();
  const { alertTeam } = await import("../watch/alert.js");
  if (S.day !== today()) Object.assign(S, { day: today(), count: 0 });
  let sent = 0;
  for (const card of cards) {
    if (S.sent.some((x) => x.key === keyOf(card))) continue;
    if (S.count >= num("URGENT_MAX_PER_DAY", 15)) {
      console.log("[desk] over the day's limit, not told:", (card.title_en || "").slice(0, 80));
      continue;
    }
    S.sent = [{ at: Date.now(), key: keyOf(card), headline: String(card.source_title || card.title_en || "").slice(0, 200), title_fa: card.title_fa, source: card.source_name || "", url: card.source_url || "", advisory: !!card.advisory }, ...S.sent];
    S.count++;
    sent++;
  }
  if (!sent) return 0;
  // Remembered before it is sent: a restart in between must not tell the team twice.
  await persist();
  for (const card of cards) {
    if (!S.sent.some((x) => x.key === keyOf(card) && Date.now() - x.at < 60000)) continue;
    await alertTeam({ card, where: card.source_name }).catch((e) => console.log("[desk] alert failed:", String(e.message || e)));
    console.log("[desk] told:", card.source_name, "|", String(card.source_title || card.title_en || "").slice(0, 100));
  }
  return sent;
}

export async function deskStatus() {
  await load().catch(() => {});
  if (S.day !== today()) Object.assign(S, { day: today(), count: 0 });
  return { enabled: deskEnabled(), today: { date: S.day, sent: S.count, limit: num("URGENT_MAX_PER_DAY", 15) }, error: S.lastError, sent: told(Date.now()).slice(0, 40), judged: S.log };
}

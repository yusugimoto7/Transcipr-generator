// The mail lane (Hamed, Dec 3 2026, item 5 of the study of who is first): some of what the fastest
// practitioners post never stands on a website. The immigration department's answers to
// representatives' questions (IMMReps, "IRCC REP-2026-…") and an association's bulletins to its
// members (CAPIC) arrive by email, and a practitioner who reads his mail has them hours or days
// before any outlet.
//
// The app already reads the owner's Gmail for the Lexbase newsletter (read-only, an App Password).
// Here it reads ONE label and nothing else: «Topic Engine» (MAIL_LANE_LABEL). Whatever the owner
// puts under that label, by hand or with a Gmail filter on a sender, is read every
// MAIL_LANE_MINUTES (default 10), written as a card from the email's own words and handed to the
// urgent desk. A mailbox is full of clients' names and file numbers: nothing outside the label is
// ever opened, and the card's prompt refuses anything about one person's case.
//
// The email's text is kept with the card as its source (`image_text`, the field every writing step
// already reads for a topic that has no web page). State on editing-data: mail/lane.json.

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { mailCardsPrompt, parseTopics } from "./prompts.js";
import { glossaryBlock } from "./glossary.js";
import { openaiEnabled, openaiRewrite } from "./openai.js";
import { callClaude } from "./anthropic.js";
import { cleanText } from "./clean-text.js";
import { isDrawCard } from "./candidates.js";
import { textOf } from "./watch/extract.js";
import { deskPick, deskSend } from "./alerts/desk.js";

const STORE_PATH = "mail/lane.json";
const LOOK_DAYS = 4;
const KEEP_CARDS_MS = 14 * 24 * 3600 * 1000;
const MAX_CARDS_KEPT = 40;
const PER_POLL = 4;

const S =
  globalThis.__sugimotoMailLane ||
  (globalThis.__sugimotoMailLane = { cards: [], seen: new Map(), loaded: false, loading: null, polling: null, sha: null, lastPoll: 0, lastError: "", label: "", found: null, log: [] });

const num = (name, dflt) => Number(process.env[name]) || dflt;
const today = () => new Date().toISOString().slice(0, 10);
const labelName = () => (process.env.MAIL_LANE_LABEL || "Topic Engine").trim();

export function mailLaneEnabled() {
  return process.env.MAIL_LANE !== "off" && !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) && (openaiEnabled() || !!process.env.ANTHROPIC_API_KEY);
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
            for (const [k, ts, why] of cur.data.seen || []) S.seen.set(k, { ts, why });
            S.cards = (cur.data.cards || []).filter((c) => c && c.title_fa);
          }
        } catch (e) {
          console.log("[mail lane] state not read:", String(e.message || e));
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
  const seen = [...S.seen.entries()].sort((a, b) => b[1].ts - a[1].ts).slice(0, 400).map(([k, v]) => [k, v.ts, v.why || ""]);
  const data = { updated: new Date().toISOString(), seen, cards: S.cards.slice(0, MAX_CARDS_KEPT) };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await st.put(STORE_PATH, data, S.sha, "app: mail lane");
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      return;
    } catch (e) {
      const cur = await st.get(STORE_PATH).catch(() => null);
      S.sha = cur ? cur.sha : null;
      if (attempt) console.log("[mail lane] state not saved:", String(e.message || e));
    }
  }
}

// The mail under the label that was not seen before: [{ id, date, subject, from, text }]. Only the
// label's own folder is opened, read-only. `found` says whether the label exists at all, so the
// status page can tell "no mail yet" from "make the label first".
async function newMail(nowMs) {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "") },
    logger: false,
  });
  const out = [];
  await client.connect();
  try {
    const want = labelName().toLowerCase();
    const boxes = await client.list();
    const box = boxes.find((b) => String(b.path || "").toLowerCase() === want || String(b.name || "").toLowerCase() === want);
    S.label = labelName();
    S.found = !!box;
    if (!box) return out;
    await client.mailboxOpen(box.path, { readOnly: true });
    const uids = (await client.search({ since: new Date(nowMs - LOOK_DAYS * 86400000) }, { uid: true })) || [];
    for (const uid of uids.slice(-40).reverse()) {
      const head = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
      const id = String((head && head.envelope && head.envelope.messageId) || `${box.path}:${uid}`);
      if (S.seen.has(id)) continue;
      if (out.length >= PER_POLL) break;
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg || !msg.source) continue;
      const parsed = await simpleParser(msg.source);
      const text = String(parsed.text || (parsed.html ? textOf(parsed.html) : "") || "").replace(/\n{3,}/g, "\n\n").trim();
      const from = parsed.from && parsed.from.value && parsed.from.value[0] ? parsed.from.value[0].name || parsed.from.value[0].address || "" : "";
      out.push({ id, date: (parsed.date || new Date()).toISOString(), subject: String(parsed.subject || "").trim(), from: String(from).trim(), text: text.slice(0, 20000) });
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

function toCard(m, w, nowMs) {
  const title_fa = cleanText(String(w.title_fa || "")).trim();
  if (!title_fa) return null;
  return {
    title_fa,
    title_en: cleanText(String(w.title_en || m.subject || "")).trim().slice(0, 160),
    field: w.field || "Policy",
    page: w.page === "EU" ? "EU" : "CA",
    why_now: cleanText(String(w.why_now || "")).trim(),
    date: m.date.slice(0, 10),
    source_url: "",
    source_name: `Email · ${m.from || "the team's mailbox"}`.slice(0, 80),
    source_title: m.subject,
    snippet: m.text.slice(0, 1500),
    // the email itself is the source of every later step; there is no page to fetch
    image_text: `[Email received ${m.date.slice(0, 10)} from ${m.from || "unknown"}: ${m.subject}]\n${m.text}`.slice(0, 20000),
    grounding: "full",
    score: Math.min(98, Math.max(70, Number(w.score) || 85)),
    mail: true,
    lane: true,
    found_at: nowMs,
    _ts: nowMs,
  };
}

export async function pollMailLane({ reason = "clock", force = false } = {}) {
  if (!mailLaneEnabled()) return mailLaneStatus();
  if (S.polling) return S.polling;
  const every = Math.max(5, num("MAIL_LANE_MINUTES", 10)) * 60 * 1000;
  if (!force && S.lastPoll && Date.now() - S.lastPoll < every - 30 * 1000) return mailLaneStatus();
  S.polling = (async () => {
    const nowMs = Date.now();
    const log = { at: new Date(nowMs).toISOString(), reason, mail: 0, made: 0, skipped: {}, titles: [] };
    const note = (why) => (log.skipped[why] = (log.skipped[why] || 0) + 1);
    try {
      await load();
      const mail = await newMail(nowMs);
      log.mail = mail.length;
      const ready = [];
      for (const m of mail) {
        if (m.text.length < 300) {
          S.seen.set(m.id, { ts: nowMs, why: "too little text" });
          note("too little text");
        } else ready.push(m);
      }
      const made = [];
      if (ready.length) {
        let written = null;
        try {
          written = parseTopics(await rewrite(mailCardsPrompt(ready, today()) + (await glossaryBlock("fa")), 1800)) || [];
        } catch (e) {
          S.lastError = "write: " + String(e.message || e);
          console.log("[mail lane] write failed:", S.lastError);
        }
        for (const w of written || []) {
          const i = Number(w.id);
          if (!Number.isInteger(i) || !ready[i] || S.seen.has(ready[i].id)) continue;
          const m = ready[i];
          const card = w.skip ? null : toCard(m, w, nowMs);
          const why = w.skip ? "model: " + String(w.reason || "nothing general in it").slice(0, 60) : !card ? "model: no title" : isDrawCard(card) ? "draw result" : "";
          S.seen.set(m.id, { ts: nowMs, why: why || "card" });
          if (why) {
            note(why.split(":")[0]);
            continue;
          }
          S.cards = [card, ...S.cards.filter((c) => c.title_fa !== card.title_fa)].slice(0, MAX_CARDS_KEPT);
          made.push(card);
          log.made++;
          log.titles.push(card.title_fa);
        }
      }
      const tell = await deskPick(made, { kind: "mail" }).catch(() => []);
      S.cards = S.cards.filter((c) => (c._ts || 0) >= nowMs - KEEP_CARDS_MS);
      if (mail.length) await persist();
      await deskSend(tell).catch(() => {});
      if (!/^write:/.test(S.lastError) || log.made) S.lastError = "";
    } catch (e) {
      S.lastError = String(e.message || e).slice(0, 200);
      console.log("[mail lane] read failed:", S.lastError);
    }
    S.lastPoll = Date.now();
    S.log = [log, ...S.log].slice(0, 30);
    if (log.mail) console.log("[mail lane]", JSON.stringify({ ...log, titles: undefined }));
    else if (S.found === false && !S.saidLabel) {
      S.saidLabel = true;
      console.log(`[mail lane] no label «${labelName()}» in the mailbox yet`);
    }
    return mailLaneStatus();
  })().finally(() => (S.polling = null));
  return S.polling;
}

export function mailLaneCards() {
  if (!S.loaded && !S.loading) load().catch(() => {});
  return S.cards;
}
export async function mailLaneReady() {
  if (!mailLaneEnabled()) return;
  await load().catch(() => {});
}

export function mailLaneStatus() {
  return {
    enabled: mailLaneEnabled(),
    mailbox: !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
    label: labelName(),
    label_found: S.found,
    every_minutes: Math.max(5, num("MAIL_LANE_MINUTES", 10)),
    last_poll: S.lastPoll ? new Date(S.lastPoll).toISOString() : "",
    error: S.lastError,
    cards: S.cards.length,
    log: S.log,
  };
}

// Lexbase (Richard Kurland's monthly immigration newsletter) as a topic
// source. It is a paid subscription that only arrives by email as a PDF, so
// the app reads it from the owner's Gmail over IMAP with an App Password:
// read-only, and only mail from the Lexbase sender is ever opened.
//
// Each issue is split into its items (policy notes and Federal Court
// summaries) and each item becomes one candidate. Court items link to the
// public decision on CanLII, built from the neutral citation; the rest link to
// /api/lexbase/<issue>/<n>, which shows that item's text. The newsletter's
// text drives ideas and grounds the card; the pipeline writes original Farsi
// from it and never reproduces it.
//
// State is in memory and rebuilt from the mailbox on start (a daily refresh
// after that). Splitting costs one cheap model call per issue, so a rebuild
// is about a cent.

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { openaiEnabled, openaiRewrite } from "../openai.js";
import { callClaude } from "../anthropic.js";
import { focusOf } from "../candidates.js";
import { getRecords, saveRecord } from "../workspace.js";
import { findFigures, readFigures, insertFigures, FIG_OPEN } from "./figures.js";
import { heavy } from "../heavy.js";

export const LEXBASE_SENDER = process.env.LEXBASE_SENDER || "lexbase@canimmigrate.com";
// Every issue from the past year stays on the platform.
const LOOKBACK_DAYS = Number(process.env.LEXBASE_LOOKBACK_DAYS) || 400;
const EAGER_ISSUES = 2; // split at once; older issues when first opened
const TTL_MS = 24 * 60 * 60 * 1000;

export function lexbaseEnabled() {
  return !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

function publicBase() {
  return (process.env.PUBLIC_BASE_URL || "https://sugimoto-topic-engine.onrender.com").replace(/\/+$/, "");
}

// ── mailbox ──────────────────────────────────────────────────────────────────
// Returns [{ id, date, subject, pdfs: [{ filename, buffer }] }] for Lexbase mail
// in the look-back window. "All Mail" so an archived issue is still found.
async function fetchIssuesFromGmail() {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "") },
    logger: false,
  });
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000);
  const out = [];
  await client.connect();
  try {
    let box = "[Gmail]/All Mail";
    try {
      await client.mailboxOpen(box, { readOnly: true });
    } catch (_) {
      box = "INBOX";
      await client.mailboxOpen(box, { readOnly: true });
    }
    // By sender OR subject: some issues arrive from another of the editor's
    // addresses, and those were missed.
    const uids = await client.search({ or: [{ from: LEXBASE_SENDER }, { subject: "Lexbase" }], since }, { uid: true });
    for (const uid of uids || []) {
      const msg = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
      if (!msg || !msg.source) continue;
      const parsed = await simpleParser(msg.source);
      const pdfs = (parsed.attachments || [])
        .filter((a) => /pdf/i.test(a.contentType || "") || /\.pdf$/i.test(a.filename || ""))
        .map((a) => ({ filename: a.filename || "lexbase.pdf", buffer: a.content }));
      if (!pdfs.length) continue;
      out.push({ id: String(uid), date: parsed.date || msg.envelope?.date || new Date(), subject: parsed.subject || "", pdfs });
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

// One issue's PDF files, fetched again from the mailbox when a story needs a
// screenshot of the original (the issue list keeps only the text). The last
// few are kept in memory: a story's pages usually come from the same issue.
const pdfCache = new Map();
export async function getLexbasePdfs(issueKeyStr) {
  const issue = issueKeyStr && typeof issueKeyStr === "object" ? issueKeyStr : cache.issues.find((x) => x.key === issueKeyStr);
  if (!issue) throw new Error("this Lexbase issue is not loaded yet; open the Lexbase tab and try again");
  const hit = pdfCache.get(issue.mailId);
  if (hit) return hit;
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "") },
    logger: false,
  });
  let pdfs = [];
  await client.connect();
  try {
    try {
      await client.mailboxOpen("[Gmail]/All Mail", { readOnly: true });
    } catch (_) {
      await client.mailboxOpen("INBOX", { readOnly: true });
    }
    const msg = await client.fetchOne(String(issue.mailId), { source: true }, { uid: true });
    if (msg && msg.source) {
      const parsed = await simpleParser(msg.source);
      pdfs = (parsed.attachments || [])
        .filter((a) => /pdf/i.test(a.contentType || "") || /\.pdf$/i.test(a.filename || ""))
        .map((a) => a.content);
    }
  } finally {
    await client.logout().catch(() => {});
  }
  if (!pdfs.length) throw new Error("the Lexbase email has no PDF attached");
  pdfCache.set(issue.mailId, pdfs);
  while (pdfCache.size > 3) pdfCache.delete(pdfCache.keys().next().value);
  return pdfs;
}

async function pdfText(buffer) {
  // The package's index.js runs a debug read of a test file when it thinks it
  // is the entry point; importing the library file directly avoids that.
  const mod = await import("pdf-parse/lib/pdf-parse.js");
  const pdf = mod.default || mod;
  const data = await pdf(buffer, { max: 0 });
  return String(data.text || "");
}

// ── splitting ────────────────────────────────────────────────────────────────
const CITATION_RE = /\b(20\d\d)\s+(FC|FCA|SCC)\s+(\d{1,5})\b/;

// The case an item is about is named in its own text ("SEEMA KUMAR IMM-289-25 2026 FC 1138 …"),
// first, before any precedent it cites. The split model's "citation" field was once another
// item's (Kumar's summary got 2026 FC 1109, an Iranian applicant's case), so the link and every
// lookup go by the excerpt, and a model citation the excerpt does not contain is dropped.
export function citationOf(text) {
  const m = String(text || "").match(CITATION_RE);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : "";
}

export function citationFromUrl(url) {
  const m = String(url || "").match(/canlii\.org\/en\/ca\/(?:fct|fca|scc)\/doc\/(20\d\d)\/\1(fc|fca|scc)(\d{1,5})\//i);
  return m ? `${m[1]} ${m[2].toUpperCase()} ${m[3]}` : "";
}

export function canliiUrl(citation) {
  const m = String(citation || "").match(CITATION_RE);
  if (!m) return "";
  const [, year, court, num] = m;
  const path = { FC: "ca/fct", FCA: "ca/fca", SCC: "ca/scc" }[court];
  const slug = `${year}${court.toLowerCase()}${num}`;
  return `https://www.canlii.org/en/${path}/doc/${year}/${slug}/${slug}.html`;
}

function splitPrompt(text) {
  return `Below is the text of one issue of a Canadian immigration law newsletter. It contains short policy/operations notes and summaries of Federal Court decisions.

Split it into its separate items. For EACH item return:
- "title": a short English title (max 90 characters) naming the specific development or ruling
- "kind": "court" if it summarizes a court decision, otherwise "policy"
- "citation": the neutral citation if present (e.g. "2026 FC 1199"), else ""
- "excerpt": the item's own text copied EXACTLY as written, up to 1500 characters, with no words added or changed

Skip the masthead, subscription notices, table of contents, editor's notes and anything that is not a substantive item. Keep every substantive item, however short: a one-paragraph policy or operations note is its own item. Never merge two notes or two decisions into one item, and never drop one.

Return ONLY a JSON array of these objects, in the order they appear. No other text.

===== NEWSLETTER TEXT =====
${text.slice(0, 120000)}
===== END =====`;
}

function parseItems(raw) {
  const t = String(raw || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const tryParse = (s) => {
    try {
      const v = JSON.parse(s);
      return Array.isArray(v) ? v : null;
    } catch (_) {
      return null;
    }
  };
  // Trailing commas are removed first: models emit them, and the array
  // regex below cannot match "},]" otherwise.
  const tidy = t.replace(/,\s*([\]}])/g, "$1");
  let v = tryParse(tidy);
  if (!v) {
    const m = tidy.match(/\[\s*\{[\s\S]*\}\s*\]/);
    v = m ? tryParse(m[0]) : null;
  }
  // A short policy note is still a development; only fragments are dropped.
  return (v || []).filter((o) => o && o.title && o.excerpt && String(o.excerpt).trim().length >= 30);
}

async function splitIssue(text) {
  const prompt = splitPrompt(text);
  let raw = "";
  if (openaiEnabled()) {
    try {
      raw = await openaiRewrite(prompt);
    } catch (e) {
      if (!process.env.ANTHROPIC_API_KEY) throw e;
      raw = await callClaude([{ role: "user", content: prompt }], false, 8000);
    }
  } else {
    raw = await callClaude([{ role: "user", content: prompt }], false, 8000);
  }
  return parseItems(raw);
}

// The issue's month, from its subject ("Lexbase - July/August 2026" → 2026-07);
// the send date only when the subject has none. An issue can be mailed in
// the following month.
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function issueKeyOf(subject, date) {
  const m = String(subject || "").toLowerCase().match(new RegExp("(" + MONTHS.join("|") + ")\\b[^0-9]{0,20}(20\\d\\d)"));
  if (m) return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}`;
  return issueKey(date);
}

function issueKey(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

// How a Federal Court decision ended, read from the summary's own words
// ("The application is dismissed.", "JR allowed.", "sent back for
// redetermination"). The concluding sentence wins, so it is the last match.
// "" when the summary does not say: the label is never guessed.
export function courtOutcome(text) {
  const sentences = String(text || "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/);
  let out = "";
  for (const s of sentences) {
    const about = /\b(application|judicial review|JR|appeal|petition|the matter)\b/i.test(s);
    const ended = /^\s*(application|JR|appeal)?\s*(allowed|granted|dismissed)\b/i.test(s);
    if (about || ended) {
      if (/\b(is|was|are|were|be|been)\s+(allowed|granted)\b|\b(application|JR|appeal)\s+(allowed|granted)\b|^\s*(allowed|granted)\b/i.test(s)) out = "allowed";
      else if (/\b(is|was|are|were|be|been)\s+dismissed\b|\b(application|JR|appeal)\s+dismissed\b|^\s*dismissed\b/i.test(s)) out = "dismissed";
    }
    if (/\b(set aside|remitted|sent back|returned)\b[^.]*\b(redetermination|reconsideration|different officer|new decision)\b/i.test(s)) out = "allowed";
  }
  return out;
}

function toCandidate(issue, n, it) {
  const excerpt = String(it.excerpt || "").replace(/\s+/g, " ").trim();
  const told = citationOf(it.citation);
  const citation = citationOf(excerpt) || (told && excerpt.replace(/\s+/g, " ").includes(told) ? told : "");
  const url = canliiUrl(citation) || `${publicBase()}/api/lexbase/${issue.key}/${n}`;
  const ms = new Date(issue.date).getTime();
  const title = String(it.title || "").trim().slice(0, 140);
  return {
    key: `lexbase/${issue.key}/${n}`,
    source_url: url,
    title,
    snippet: excerpt.slice(0, 900),
    text: excerpt,
    source_name: "Lexbase",
    published: new Date(ms).toISOString(),
    published_ms: ms,
    newsletter: "lexbase",
    kind: it.kind === "court" ? "court" : "policy",
    citation,
    outcome: it.kind === "court" ? courtOutcome(excerpt) : "",
    issue: issue.key,
    n,
    focus: focusOf({ title, text: excerpt }),
    // the item holds a table or figure read from a picture (lib/newsletter/figures.js)
    figures: excerpt.includes(FIG_OPEN),
  };
}

// ── cache ─────────────────────────────────────────────────────────────────────
// Every issue in the look-back window stays listed, so past issues' topics
// remain on the platform. Only the newest issues are split at once (they feed
// the main deck); an older one is split the first time it is opened, so a
// restart does not pay for a year of splits.
const cache = { at: 0, issues: [], items: [], status: null, inflight: null };

function publish() {
  cache.items = cache.issues.flatMap((i) => i.items || []);
}

function setIssueStatus(issue) {
  const s = cache.status && cache.status.issues;
  if (!s) return;
  const row = {
    key: issue.key,
    subject: issue.subject,
    ...(issue.error
      ? { error: issue.error }
      : issue.items
        ? { items: issue.items.length, court: issue.items.filter((x) => x.kind === "court").length }
        : { pending: true }),
  };
  const i = s.findIndex((x) => x.key === issue.key);
  if (i >= 0) s[i] = row;
  else s.push(row);
}

// A split is kept in the Sheet (chunks of 10 items, under a cell's size
// limit), so a restart reloads it instead of paying for it again — and the
// item numbers, which the section's cards are keyed by, stay the same.
const CHUNK = 10;
function splitId(issue) {
  return `lexsplit:${issue.key}:${issue.mailId}:`;
}
async function loadStoredSplit(issue) {
  const recs = await getRecords(splitId(issue)).catch(() => []);
  if (!recs.length) return null;
  recs.sort((a, b) => (a.chunk || 0) - (b.chunk || 0));
  if (recs.length !== (recs[0].chunks || 0)) return null; // incomplete save
  return recs.flatMap((r) => r.items || []);
}
async function storeSplit(issue, split) {
  const chunks = Math.ceil(split.length / CHUNK);
  for (let c = 0; c < chunks; c++) {
    await saveRecord({
      id: splitId(issue) + c,
      type: "lexsplit",
      title_en: `${issue.subject} (${c + 1}/${chunks})`,
      chunk: c,
      chunks,
      items: split.slice(c * CHUNK, (c + 1) * CHUNK).map((it) => ({
        title: it.title, kind: it.kind, citation: it.citation || "", excerpt: String(it.excerpt || "").slice(0, 1500),
      })),
    });
  }
}

// The pictures of an issue (tables pasted as images, charts, screenshots of emails) are read once and
// kept in the Sheet like the split, in chunks under a cell's size limit; an issue with none keeps an
// empty record, so its pages are not drawn again after every restart.
const FIG_CHUNK = 4;
function figId(issue) {
  // 2: a picture is placed by the three lines above and under it (one short line placed nothing)
  return `lexfig2:${issue.key}:${issue.mailId}:`;
}
async function loadStoredFigures(issue) {
  const recs = await getRecords(figId(issue)).catch(() => []);
  if (!recs.length) return null;
  recs.sort((a, b) => (a.chunk || 0) - (b.chunk || 0));
  if (recs.length !== (recs[0].chunks || 0)) return null; // incomplete save
  return recs.flatMap((r) => r.figures || []);
}
async function storeFigures(issue, figs) {
  const chunks = Math.max(1, Math.ceil(figs.length / FIG_CHUNK));
  for (let c = 0; c < chunks; c++) {
    await saveRecord({
      id: figId(issue) + c,
      type: "lexfig",
      title_en: `${issue.subject} pictures (${c + 1}/${chunks})`,
      chunk: c,
      chunks,
      figures: figs.slice(c * FIG_CHUNK, (c + 1) * FIG_CHUNK),
    });
  }
}

// The issue's text with what its pictures say put where they are printed (Hamed, Nov 25 2026: an
// item's table was a picture, so its figures never reached the card, the script or the story).
// `buffers`: the issue's PDFs when they are in hand (a refresh), else they are fetched from the
// mailbox. A failure leaves the text as it was and is tried again on the next split.
async function ensureFigures(issue, buffers = null) {
  if (issue.figured || issue.error) return;
  issue.figured = true;
  try {
    let figs = await loadStoredFigures(issue);
    if (!figs) {
      if (!openaiEnabled()) return; // reading a picture needs the vision model
      const pdfs = buffers || (await getLexbasePdfs(issue));
      const found = await heavy("pdf", () => findFigures(pdfs));
      figs = found.length ? await readFigures(found) : [];
      await storeFigures(issue, figs).catch((e) => console.log("[lexbase figures] not stored:", String(e?.message || e).slice(0, 120)));
      console.log(`[lexbase figures] ${issue.key}: ${found.length} pictures found, ${figs.length} with words`);
    }
    if (figs.length) {
      const r = insertFigures(issue.text, figs);
      issue.text = r.text;
      console.log(`[lexbase figures] ${issue.key}: ${r.placed} of ${figs.length} placed in the text`);
    }
  } catch (e) {
    issue.figured = (issue.figureTries = (issue.figureTries || 0) + 1) >= 2;
    console.log("[lexbase figures] failed:", String(e?.message || e).slice(0, 160));
  }
}

// Each item's whole text, by rule (Nov 12 2026: the split model copies at most 1500 characters of an
// item, so a two-page item stopped at its table and lost the notes that say what its figures count).
// The item runs from where its excerpt starts in the issue to where the next item's starts; the
// running page headers are taken out, and a numbered heading or section title left at its end (the
// next item's) is cut off. The model's excerpt stays when its start cannot be found.
// each piece on its own: the PDF's text can come out in another order
const PAGE_HEAD = new RegExp(
  [
    "ISSN\\s*\\d{4}-\\d{3,4}",
    "['‘’\"]?LEXBASE['‘’\"]?\\s*Registered\\s+Trademark\\s*(?:TM|™)?",
    "\"?NO\\s+REPRODUCTION\\s+OR\\s+DISTRIBUTION\\s+IN\\s+WHOLE\\s+OR\\s+IN\\s+PART\"?",
    "\"?WITHOUT\\s+THE\\s+EXPRESS\\s+WRITTEN\\s+PERMISSION\\s+OF\\s+LEXBASE\\.?\"?",
    "©\\s*Copyright\\s*\\d{4}\\s*[-–]\\s*\\d{4}\\s*Lexbase",
    "LEXBASE\\s+VOLUME\\s+\\d+,\\s*ISSUE\\s+\\d+",
    "\\s[-–]\\s*\\d{1,2}\\s*[-–]\\s",
  ].join("|"),
  "g"
);
const flatText = (t) => String(t || "").replace(PAGE_HEAD, " ").replace(/\s+/g, " ").trim();
export function withFullTexts(issueText, split) {
  const text = flatText(issueText);
  const starts = [];
  let from = 0;
  for (const it of split) {
    const ex = flatText(it.excerpt);
    let at = -1;
    for (const off of [0, 20, 60, 120]) {
      const probe = ex.slice(off, off + 50);
      if (probe.length < 30) break;
      const i = text.indexOf(probe, from);
      if (i >= 0) {
        at = Math.max(from, i - off);
        break;
      }
    }
    // The item starts at its own heading («1. Forecast – 14,702,000 Temporary Residents in 2027»), which
    // the split's excerpt leaves out: the heading is the item's own words and often holds its main
    // figure (Nov 25 2026). It is the numbered line that ends right where the excerpt begins.
    if (at >= 0) {
      const back = text.slice(Math.max(from, at - 260), at);
      // a heading follows the end of the item before it (a full stop, a closing quote, a section title
      // in capitals), never a word in mid-sentence («under section 25. Application allowed …»)
      const h = back.match(/(?:^|[.!?”"’):;\]A-Z0-9])\s+(\d{1,2}\.\s+[A-Z“"‘(][^.]{2,200})\s*$/) || back.match(/^(\d{1,2}\.\s+[A-Z“"‘(][^.]{2,200})\s*$/);
      if (h) at -= back.length - back.lastIndexOf(h[1]);
    }
    starts.push(at);
    if (at >= 0) from = at + 1;
  }
  return split.map((it, k) => {
    const at = starts[k];
    if (at < 0) return it;
    const next = starts.slice(k + 1).find((x) => x > at);
    let full = text.slice(at, next === undefined ? Math.min(text.length, at + 14000) : next).trim();
    // the next item's own heading, left at the end of this one
    full = full.replace(/\s+\d{1,2}\.\s+[^.]{0,160}$/, "").replace(/\s+[A-Z][A-Z ()0-9,'’-]{18,}(?:\s+[A-Z][\w ,'’()-]{0,120})?$/, "").trim();
    const ex = String(it.excerpt || "");
    return full.length > ex.length ? { ...it, excerpt: full.slice(0, 14000) } : it;
  });
}

// Splits an issue into items once; concurrent callers share the same work.
export function ensureSplit(issue) {
  if (issue.items || issue.error) return Promise.resolve(issue);
  if (!issue.splitting) {
    issue.splitError = "";
    issue.splitting = (async () => {
      await ensureFigures(issue);
      const stored = await loadStoredSplit(issue);
      if (stored && stored.length) return stored;
      const split = await splitIssue(issue.text);
      await storeSplit(issue, split).catch((e) => console.log("[lexbase] split not stored:", String(e?.message || e)));
      return split;
    })()
      .then((split) => {
        issue.items = withFullTexts(issue.text, split).map((it, i) => toCandidate(issue, i + 1, it));
      })
      .catch((e) => {
        issue.splitError = "split failed: " + String(e.message || e).slice(0, 120);
      })
      .finally(() => {
        issue.splitting = null;
        publish();
        setIssueStatus(issue.items ? issue : { ...issue, error: issue.splitError });
      });
  }
  return issue.splitting.then(() => issue);
}

async function refresh() {
  const status = { checkedAt: new Date().toISOString(), mailbox: "", issues: [] };
  cache.status = cache.status || status;
  try {
    const mails = await fetchIssuesFromGmail();
    mails.sort((a, b) => new Date(b.date) - new Date(a.date));
    status.mailbox = `ok (${mails.length} Lexbase email${mails.length === 1 ? "" : "s"} in the last ${LOOKBACK_DAYS} days)`;
    const issues = [];
    for (const m of mails) {
      // The sender also mails renewal forms, invoices, corrections and the yearly
      // subscription offer («Lexbase - 2027 Subscription», Hamed Dec 9 2026: it showed as an
      // empty issue and, dated this month, hid the month's real issue as its «resend»); only
      // issues count.
      if (/renew|invoice|receipt|payment|subscri|correction/i.test(m.subject || "")) continue;
      const key = issueKeyOf(m.subject, m.date);
      if (issues.some((i) => i.key === key)) continue; // a resend of the same issue
      // Reuse what is already known about this issue (restarts aside).
      const prev = cache.issues.find((i) => i.key === key && i.mailId === m.id);
      if (prev) {
        issues.push(prev);
        continue;
      }
      let text = "";
      let error = "";
      for (const p of m.pdfs) {
        try {
          text += "\n\n" + (await pdfText(p.buffer));
        } catch (e) {
          error = "PDF could not be read: " + String(e.message || e).slice(0, 120);
        }
      }
      if (text.trim().length < 500) error = error || "PDF text too short to use";
      // The whole issue's text is kept so the editor can read the original.
      const issue = { key, mailId: m.id, date: m.date, subject: m.subject, items: null, text: text.trim(), ...(error ? { error } : {}) };
      // the newest issues are split at once: their pictures are read now, while the PDFs are in hand
      if (!error && issues.filter((x) => !x.error).length < EAGER_ISSUES) await ensureFigures(issue, m.pdfs.map((p) => p.buffer));
      issues.push(issue);
    }
    cache.issues = issues;
    cache.status = status;
    for (const i of issues) setIssueStatus(i);
    publish();
    // Newest issues first, published one by one as each is split.
    for (const i of issues.filter((x) => !x.error).slice(0, EAGER_ISSUES)) await ensureSplit(i);
  } catch (e) {
    status.mailbox = "error: " + String(e.message || e).slice(0, 200);
    cache.status = status;
  }
  cache.at = Date.now();
}

// Items from split issues plus a status report. A due refresh runs in the
// background; the first call after start returns nothing until the newest
// issue is split (or waits, when asked).
export async function getLexbaseItems({ wait = false, waitMs = 0 } = {}) {
  if (!lexbaseEnabled()) {
    return { items: [], status: { mailbox: "GMAIL_USER / GMAIL_APP_PASSWORD not set", issues: [] } };
  }
  if (Date.now() - cache.at > TTL_MS && !cache.inflight) {
    cache.inflight = refresh().finally(() => (cache.inflight = null));
  }
  if (wait && cache.inflight) await cache.inflight;
  else if (waitMs && cache.inflight) await Promise.race([cache.inflight, new Promise((r) => setTimeout(r, waitMs))]);
  return { items: cache.items, status: cache.status || { pending: true, issues: [] } };
}

// Issues newest first, each with its items, for the newsletter section.
export function getLexbaseIssues() {
  return cache.issues
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .filter((i) => !i.error)
    .map((i) => i);
}

export function getLexbaseItem(issueKeyStr, n) {
  return cache.items.find((it) => it.issue === issueKeyStr && String(it.n) === String(n)) || null;
}

// The item a card came from. A court card is matched by its case (the citation on the card or in
// its CanLII link, found in the item's own text) or by the start of its stored text, never by
// "issue + number" alone: issues are keyed by month and splits can be numbered differently, and
// that fallback once showed (and grounded scripts on) Kumar's case under Raeisi Ardali's card.
// A policy card has no case, so issue + number still decides when its link or text cannot.
export function findLexbaseItem(topic) {
  if (!topic) return null;
  const url = String(topic.source_url || "");
  const head = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const snip = head(topic.snippet);
  const cite = citationOf(topic.citation) || citationFromUrl(url);
  const sameText = (it) => snip.length > 40 && head(it.text) === snip;
  if (cite) {
    const ofCase = (it) => it.citation === cite || citationOf(it.text) === cite;
    return cache.items.find((it) => ofCase(it) && sameText(it)) || cache.items.find(ofCase) || cache.items.find(sameText) || null;
  }
  const same = topic.issue && topic.n ? cache.items.filter((it) => it.issue === topic.issue && String(it.n) === String(topic.n)) : [];
  const fits = (it) => (url && it.source_url === url) || sameText(it);
  return (
    same.find(fits) ||
    (url && !/\/api\/lexbase\//.test(url) && cache.items.find((it) => it.source_url === url)) ||
    cache.items.find(sameText) ||
    (same.length === 1 && !citationOf(same[0].text) ? same[0] : null) ||
    null
  );
}

export function getLexbaseIssueText(issueKeyStr) {
  const i = cache.issues.find((x) => x.key === issueKeyStr);
  return i ? { key: i.key, subject: i.subject, text: i.text || "" } : null;
}

export const _test = {
  parseItems,
  splitPrompt,
  issueKey,
  toCandidate,
  // Load issues without a mailbox, for local checks of what consumes them.
  seed(issues) {
    cache.issues = issues;
    cache.items = issues.flatMap((i) => i.items);
    cache.at = Date.now();
    cache.status = { mailbox: "seeded", issues: [] };
  },
};

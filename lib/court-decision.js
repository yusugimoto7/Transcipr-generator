// The opening of a court decision itself, for a topic that rests on a short summary of it (a
// Lexbase item, a news report). Hamed, Dec 1 2026, on a mandamus story: «متقاضی اهل کدوم کشور؟!
// چه پرونده‌ای؟!» The newsletter's excerpt gave neither the applicant's country nor what he had
// applied for; a decision's first paragraphs do («… is a citizen of Nigeria who seeks judicial
// review of … his study permit application»).
//
// Where the text comes from, by the decision's neutral citation: the A2AJ Canadian Legal Data API
// (api.a2aj.ca, an open research service that republishes the courts' own texts), then the Federal
// Court's own site. CanLII is not asked: it refuses servers. A text is used only when it carries
// the same citation (and the same file number when the summary names one), since a wrong link once
// had a card written about another person's case.

import { getRecords, saveRecord } from "./workspace.js";

const CITE = /\b(20\d\d)\s+(FCA|FC|SCC)\s+(\d{1,5})\b/;
const DOCKET = /\b((?:IMM|T|A|DES)-\d{1,6}-\d{2})\b/;
const OPENING_CHARS = 4500;
const mem = new Map(); // citation -> { text, url, at }
const MISS_MS = 6 * 3600 * 1000; // a fresh decision reaches the open copies some days after it is given

export function isCourtTopic(topic) {
  return !!topic && (topic.kind === "court" || topic.field === "Court" || !!topic.citation);
}

export function citationOf(topic, text = "") {
  for (const s of [topic && topic.citation, String(text).slice(0, 500), topic && topic.source_title, topic && topic.title_en, topic && topic.source_url]) {
    const m = String(s || "").match(CITE);
    if (m) return `${m[1]} ${m[2].toUpperCase()} ${Number(m[3])}`;
  }
  const u = String((topic && topic.source_url) || "").match(/\/(20\d\d)(fca|fc|scc)(\d{1,5})\//i);
  return u ? `${u[1]} ${u[2].toUpperCase()} ${Number(u[3])}` : "";
}

const flat = (s) => String(s || "").replace(/\s+/g, " ");
// The same decision: its citation stands in the text, and so does the summary's file number.
function same(text, cite, docket) {
  const t = flat(text).toUpperCase();
  if (!t.includes(cite.toUpperCase())) return false;
  return !docket || t.includes(docket.toUpperCase());
}

async function getJson(url, ms = 15000) {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

async function fromA2aj(cite) {
  const d = await getJson(`https://api.a2aj.ca/fetch?citation=${encodeURIComponent(cite)}&output_language=en`);
  const r = (d.results || [])[0];
  const text = r && (r.unofficial_text_en || r.unofficial_text_fr);
  return text ? { text: String(text), url: r.url_en || r.url_fr || "" } : null;
}

const COURT_SITES = { FC: "https://decisions.fct-cf.gc.ca/fc-cf/decisions/en", FCA: "https://decisions.fca-caf.gc.ca/fca-caf/decisions/en" };
async function fromCourt(cite) {
  const base = COURT_SITES[cite.split(" ")[1]];
  if (!base) return null;
  const res = await fetch(`${base}/d/s/index.do?cont=${encodeURIComponent(`"${cite}"`)}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const m = (await res.text()).match(/\/item\/(\d+)\/index\.do/);
  if (!m) return null;
  const url = `${base}/item/${m[1]}/index.do`;
  const { fetchArticleText } = await import("./news.js");
  const text = await fetchArticleText(url, { timeoutMs: 15000, maxChars: 12000 });
  return text ? { text, url } : null;
}

// From the reasons on: the court's page opens with its menus and the catalogue entry.
function opening(text) {
  const t = String(text).replace(/\r/g, "");
  const at = t.search(/\bDocket:|\bBETWEEN:|\bJUDGMENT AND REASONS\b|\bREASONS FOR JUDGMENT\b|\bORDER AND REASONS\b/);
  return t.slice(at > 0 && at < 3000 ? at : 0).replace(/\n{3,}/g, "\n\n").trim().slice(0, OPENING_CHARS);
}

// A labelled block for the source text, "" when the decision is not found or is another one.
export async function decisionOpening(topic, itemText = "") {
  if (!isCourtTopic(topic)) return "";
  const cite = citationOf(topic, itemText);
  if (!cite) return "";
  // the summary already is the decision (a court's own page read whole): nothing to add
  if (String(itemText).length > 9000 && same(itemText, cite, "")) return "";
  const docket = (String(itemText).slice(0, 600).match(DOCKET) || [])[1] || "";
  let hit = mem.get(cite);
  if (!hit || (!hit.text && Date.now() - hit.at > MISS_MS)) {
    const id = "decision:" + cite.replace(/\s+/g, "-");
    const rec = (await getRecords(id).catch(() => [])).find((r) => r.id === id);
    if (rec && rec.text) hit = { text: rec.text, url: rec.url || "", at: Date.now() };
    else {
      hit = { text: "", url: "", at: Date.now() };
      for (const [name, way] of [["a2aj", fromA2aj], ["court", fromCourt]]) {
        try {
          const got = await way(cite);
          if (got && same(got.text, cite, docket)) {
            hit = { text: opening(got.text), url: got.url, at: Date.now() };
            await saveRecord({ id, type: "decision", title_en: cite, text: hit.text, url: hit.url }).catch(() => {});
            break;
          }
          if (got) console.log(`[decision] ${cite}: the text from ${name} is another decision, left out`);
        } catch (e) {
          console.log(`[decision] ${cite} from ${name}:`, String(e.message || e).slice(0, 120));
        }
      }
      if (!hit.text) console.log(`[decision] ${cite}: not found, the summary alone is used`);
    }
    mem.set(cite, hit);
  }
  if (!hit.text) return "";
  return `[The decision itself, ${cite}: its opening, from the court's published text${hit.url ? ` (${hit.url})` : ""}. It says who the applicant is (their country), what they had applied for and the background; facts may be taken from it. A sentence to be quoted or highlighted is still chosen from the text above it.]\n${hit.text}`;
}

// The decision's own page on the court's site, for a story's screenshot (lib/story/decision-shot.js):
// the same lookup as above, so a decision found once is not asked for again. "" when not found.
export async function decisionUrl(topic, itemText = "") {
  if (!isCourtTopic(topic)) return "";
  const cite = citationOf(topic, itemText);
  if (!cite) return "";
  await decisionOpening(topic, itemText).catch(() => "");
  const hit = mem.get(cite);
  if (hit && hit.url) return hit.url;
  // a summary long enough to count as the decision itself skipped the lookup: ask A2AJ for the link
  try {
    const got = await fromA2aj(cite);
    if (got && got.url && same(got.text, cite, "")) return got.url;
  } catch {}
  return "";
}

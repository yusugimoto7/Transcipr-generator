// The government's own page behind a news card (Hamed, Dec 25 2026: «Source of this news from ircc
// website»). A card about IRCC extending the provincial nominees' work permit measure came from an
// outlet's post with a picture of the dates; the change itself stood in IRCC's Operational Bulletin
// 699, updated on Dec 23, which no listing the official watch reads had carried.
//
// Once per topic, before the first piece is written (lib/supplement.js calls it): when the topic's
// own link is not a government page, the links of the article itself are looked at, then the search
// model is asked for the government page that states the same thing. A page counts only when a model
// reads it next to the news and names the sentence that states the news, and that sentence is found
// in the page word for word. It is kept as `official:<topic key>` with its text, and goes first in
// every piece's source text (lib/grounding.js) and first among the pages a story photographs.

import { openaiEnabled, openaiScript, openaiSearch } from "./openai.js";
import { fetchArticleText } from "./news.js";
import { getRecords, saveRecord, keyOf } from "./workspace.js";
import { socialNetwork } from "./social-post.js";

const GOV_HOSTS = [
  "canada.ca", "gc.ca", "welcomebc.ca", "gov.bc.ca", "ontario.ca", "alberta.ca", "immigratemanitoba.com", "novascotia.ca",
  "liveinnovascotia.com", "saskatchewan.ca", "quebec.ca", "gnb.ca", "princeedwardisland.ca", "gov.nl.ca", "gov.yk.ca",
  "gov.nt.ca", "gov.nu.ca", "europa.eu",
];
// a page that found nothing is asked again after a day: the government's page sometimes comes later
const RETRY_NONE_MS = 24 * 3600 * 1000;
const TEXT_CHARS = 6000;

function hostOf(u) {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function officialHost(url) {
  const h = hostOf(url);
  return !!h && GOV_HOSTS.some((g) => h === g || h.endsWith("." + g));
}

const norm = (s) => String(s || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/[^a-z0-9%$.,'"\u0600-\u06ff]+/g, " ").trim();

function parseJson(text, open = "{") {
  const re = open === "[" ? /\[[\s\S]*\]/ : /\{[\s\S]*\}/;
  const m = String(text || "").match(re);
  try {
    return m ? JSON.parse(m[0]) : null;
  } catch {
    return null;
  }
}

export async function getOfficial(topic) {
  if (!topic) return null;
  const id = "official:" + keyOf(topic);
  return (await getRecords(id).catch(() => [])).find((r) => r.id === id) || null;
}

// The record when one was found, for the source text and the story.
export async function officialOf(topic) {
  const r = await getOfficial(topic);
  return r && r.url && r.text ? r : null;
}

// Topics that already rest on the government's own words, or on something no page can match.
function skip(topic) {
  if (!topic || topic.unread || topic.manual) return true;
  if (topic.newsletter === "lexbase" || topic.evergreen || topic.page_id || topic.mail) return true;
  const own = [topic.source_url, ...(Array.isArray(topic.links) ? topic.links : [])].filter(Boolean);
  return own.some(officialHost);
}

// The government links in the article itself: an outlet's report names the page it rests on
// (CIC News linked Operational Bulletin 699). A post's own page is never read.
async function linksInArticle(url) {
  if (!url || socialNetwork(url) || officialHost(url)) return [];
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; SugimotoTopicBot/1.0)" }, signal: AbortSignal.timeout(12000) });
    if (!r.ok || !/html/i.test(r.headers.get("content-type") || "")) return [];
    const html = (await r.text()).slice(0, 800000);
    const out = [];
    for (const m of html.matchAll(/href="(https?:\/\/[^"#]+)"/gi)) {
      const u = m[1].replace(/&amp;/g, "&").split("?")[0];
      // a deep page, not a site's home or a section's front page
      if (officialHost(u) && new URL(u).pathname.split("/").filter(Boolean).length >= 3 && !out.includes(u)) out.push(u);
    }
    return out.slice(0, 6);
  } catch {
    return [];
  }
}

async function searchFor(topic, news) {
  try {
    const { text, citations } = await openaiSearch(`Find the official government web page that itself states this immigration news: the department's own notice, operational bulletin, public policy, program page or news release (IRCC on canada.ca, or the province's own immigration site). Not a news outlet, not a law firm, not social media.

NEWS: ${topic.title_en || topic.title_fa || ""}
${String(news || "").slice(0, 1200)}

Use ONLY these sites: ${GOV_HOSTS.join(", ")}.

Answer with a JSON array only, best first: [{"url": "..."}]. Real URLs you actually found, at most 3.`);
    const fromJson = (parseJson(text, "[") || []).map((x) => x && x.url);
    return [...new Set([...fromJson, ...(citations || []).map((c) => c.url)].filter(Boolean).map((u) => String(u).replace(/#.*$/, "")))].filter(officialHost).slice(0, 4);
  } catch {
    return [];
  }
}

// Whether the government page states the news itself, with the sentence that does, found in it.
async function confirms(topic, news, page) {
  const out = await openaiScript(`Does the OFFICIAL PAGE state the same news as the NEWS REPORT? The same measure, program, change and dates, not just the same subject.

NEWS REPORT: ${topic.title_en || topic.title_fa || ""}
${String(news || "").slice(0, 2500)}

===== OFFICIAL PAGE =====
${page.slice(0, TEXT_CHARS)}
===== END =====

Return JSON only: {"same": true or false, "quote": "if same: the one sentence of the OFFICIAL PAGE, copied exactly, that states the news' main fact", "title": "the official page's own title"}`).catch(() => "");
  const v = parseJson(out);
  if (!v || v.same !== true || !v.quote) return null;
  const q = norm(v.quote);
  if (q.length < 25 || !norm(page).includes(q)) return null;
  return { quote: String(v.quote).slice(0, 400), title: String(v.title || "").slice(0, 200) };
}

// Runs once per topic (again after a day when nothing was found). Returns the stored record.
export async function ensureOfficial(topic, newsText = async () => "") {
  if (!openaiEnabled() || skip(topic)) return null;
  const have = await getOfficial(topic);
  if (have && (have.url || Date.now() - (have.checked_at || 0) < RETRY_NONE_MS)) return have;
  const base = { id: "official:" + keyOf(topic), type: "official", checked_at: Date.now() };
  const news = String((await newsText().catch(() => "")) || topic.why_now || topic.snippet || "");
  const own = [topic.source_url, topic.post_url].filter(Boolean);
  const fromArticle = (await Promise.all(own.map(linksInArticle))).flat();
  const tried = new Set();
  const tryAll = async (urls) => {
    for (const url of urls) {
      if (tried.has(url) || tried.size >= 6) continue;
      tried.add(url);
      const page = await fetchArticleText(url, { timeoutMs: 15000, maxChars: TEXT_CHARS }).catch(() => "");
      if (String(page).length < 300) continue;
      const ok = await confirms(topic, news, page);
      if (ok) return { url, host: hostOf(url), text: page, ...ok };
    }
    return null;
  };
  const found = (await tryAll(fromArticle)) || (await tryAll(await searchFor(topic, news)));
  if (found) console.log(`[official] ${keyOf(topic).slice(0, 60)} → ${found.url}`);
  return saveRecord({ ...base, ...(found || { none: true }) });
}

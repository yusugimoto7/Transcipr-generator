// The text a topic's material is written from, in one place. Order:
//   1. a Lexbase item's own text (the newsletter is not on the web)
//   2. an official page the harvester already fetched (general ideas are
//      grounded on canada.ca pages, which block bursts and go slow; the
//      stored copy is at most a day old)
//   3. the page(s) behind the topic's link(s), fetched now — every link for
//      a topic the editor made from their own links
//   4. the excerpt stored on the card
//   — and for a provincial draw, the province's own results page ahead of
//     the news report (lib/provinces.js)
// Every writing step — scripts, Telegram post, article, carousel — uses this,
// so they can never disagree about what a topic rests on.

import { isCourtTopic, decisionOpening } from "./court-decision.js";
import { fetchArticleText, articleKey } from "./news.js";
import { getLexbaseItems, findLexbaseItem } from "./newsletter/lexbase.js";
import { officialPageText } from "./ideas/index.js";
import { readLinks, joinSources } from "./custom-news.js";
import { getRecords, keyOf } from "./workspace.js";
import { officialDrawSource } from "./provinces.js";
import { readSocialPost, socialNetwork } from "./social-post.js";
import { officialOf } from "./official-source.js";

// The topic's link: its source, else a link the team typed in as its title (a topic added from
// Studio by pasting a post's address, Nov 11 2026).
export function topicLink(topic) {
  if (!topic) return "";
  if (topic.source_url) return String(topic.source_url);
  const m = [topic.title_en, topic.title_fa, topic.title].map((t) => String(t || "").match(/https?:\/\/[^\s<>"']+/)).find(Boolean);
  return m ? m[0] : "";
}

// A post on X, Instagram, TikTok, YouTube or Facebook is read the way lib/social-post.js reads a shared
// one (its words, its video's transcript, the page it links to, an X Article's open copy), never by
// scraping the network's page, which is a login wall.
export async function socialPostText(url, maxChars = 6000) {
  if (!socialNetwork(url)) return null;
  const r = await readSocialPost(url, { readPage: (u) => fetchArticleText(u, { timeoutMs: 15000, maxChars: 4000 }) }).catch((e) => ({ text: "", why: [String(e.message || e)] }));
  return { text: String(r.text || "").slice(0, Math.max(maxChars, 9000)), why: r.why || [] };
}

// The topic's source text plus any trusted pages added because that text alone did not answer
// what the card promises (lib/supplement.js). The added pages come after the main source and
// are labelled, so a fact can always be traced to its page.
export async function sourceTextFor(topic, { maxChars = 6000 } = {}) {
  // Several pages need room each: 4,500 characters shared by four pages left the writer about a
  // thousand per page, and a researched subject read as one thin news item.
  const n = Array.isArray(topic && topic.links) ? Math.min(topic.links.length, 6) : 0;
  const budget = n > 1 ? Math.max(maxChars, n * 3000) : maxChars;
  let main = await mainSourceText(topic, { maxChars: budget });
  // A court topic rests on a short summary: the decision's own opening names the applicant's country
  // and what they had applied for (lib/court-decision.js).
  const decision = isCourtTopic(topic) && String(main || "").trim() ? await decisionOpening(topic, main).catch(() => "") : "";
  if (decision) main = `${main}\n\n${decision}`;
  const extra = await supplementText(topic).catch(() => "");
  // A topic the team added by its title alone (Studio → research, «add as a topic») has nothing to
  // write from until trusted pages are found for it: never let a model write from the title.
  if (topic && topic.manual && !String(main || "").trim() && !extra) {
    throw new Error("this topic was added by its title only and has no source text yet: paste your own carousel text, or make the scripts first so trusted pages are looked up for it");
  }
  return extra ? `${main}\n\n${extra}` : main;
}

async function supplementText(topic) {
  if (!topic) return "";
  const id = "supplement:" + keyOf(topic);
  const rec = (await getRecords(id)).find((r) => r.id === id);
  const urls = ((rec && rec.sources) || []).map((x) => x.url).filter(Boolean).slice(0, 3);
  if (!urls.length) return "";
  const read = await readLinks(urls, { perLink: 3000 });
  return read
    .filter((r) => !r.error)
    .map((r, i) => `[Additional source ${i + 1}: ${r.host} (${r.url})]\n${r.text}`)
    .join("\n\n");
}

export async function mainSourceText(topic, { maxChars = 6000 } = {}) {
  if (!topic) return "";
  const text = await ownSourceText(topic, { maxChars });
  // The government's own page that states the same news (lib/official-source.js) comes first, the
  // report the card came from after it: it may add context, the official words decide.
  const gov = await officialOf(topic).catch(() => null);
  if (!gov) return text;
  const own = gov.text.slice(0, Math.max(3000, maxChars - 1500));
  return `[Official source: ${gov.host} — ${gov.url}]\n${own}${text ? `\n\n[News report the card came from]\n${String(text).slice(0, Math.max(1500, maxChars - own.length))}` : ""}`;
}

async function ownSourceText(topic, { maxChars = 6000 } = {}) {
  if (topic.newsletter === "lexbase" || /\/api\/lexbase\//.test(topic.source_url || "")) {
    await getLexbaseItems({ waitMs: 8000 }).catch(() => {});
    const it = findLexbaseItem(topic);
    if (it && it.text) return it.text;
    // The card keeps the item's own text; the CanLII page is the whole decision, and a wrong
    // link there once had a card's material written about another person's case.
    if (String(topic.snippet || "").length >= 200) return String(topic.snippet);
  }
  if (topic.evergreen || topic.page_id) {
    const t = await officialPageText(topic).catch(() => "");
    if (t) return t.slice(0, maxChars);
  }
  // A topic made from the editor's pictures rests on their transcription,
  // plus any links that came with them.
  if (topic.image_text) {
    const pages = Array.isArray(topic.links) && topic.links.length ? joinSources(await readLinks(topic.links.slice(0, 5), { perLink: 3000 }).catch(() => [])) : "";
    return [pages, topic.image_text].filter(Boolean).join("\n\n").slice(0, Math.max(maxChars, 9000));
  }
  // A topic made from the editor's own links rests on all of them.
  if (Array.isArray(topic.links) && topic.links.length > 1) {
    const take = topic.links.slice(0, 6);
    const t = joinSources(await readLinks(take, { perLink: Math.max(2500, Math.ceil(maxChars / take.length)) }).catch(() => []));
    if (t) return t.slice(0, Math.max(maxChars, take.length * 2500));
  }
  // A card from the official-pages watch that is one update on a province's long updates page
  // (lib/watch/pages.js): the update's own words were kept with the card. The page itself holds
  // every other update of the year too, and its top would be read as this one's text.
  // The same for a notice on canada.ca, which the server cannot read (`held`).
  if (topic.watch && (topic.section || topic.held) && String(topic.snippet || "").length >= 200) return String(topic.snippet);
  let text = "";
  // A video post's words were kept when its card was made (the social lane), so the transcript
  // service is not paid twice.
  if (topic.social && topic.video) {
    const id = "transcript:" + articleKey(topic.source_url);
    const rec = (await getRecords(id).catch(() => [])).find((r) => r.id === id);
    if (rec && rec.text) text = String(rec.text).slice(0, maxChars);
  }
  const link = topicLink(topic);
  // a card from the social lane already holds the post's words: the paid reader is not run again
  const held = topic.social && String(topic.snippet || "").length >= 200;
  if (!text && link && socialNetwork(link) && !held) text = ((await socialPostText(link, maxChars)) || {}).text || "";
  if (!text && link && !socialNetwork(link)) text = await fetchArticleText(link, { maxChars }).catch(() => "");
  if (!text && topic.snippet) text = String(topic.snippet);
  // A provincial draw: the province's own results page comes first, the
  // news report after it (it may add context, never contradict the original).
  const official = await officialDrawSource(topic).catch(() => null);
  if (official) {
    const own = official.text.slice(0, Math.max(3000, maxChars - 1500));
    return `[Official source: ${official.name} — ${official.url}]\n${own}${text ? `\n\n[News report]\n${text.slice(0, 1500)}` : ""}`;
  }
  return text;
}

// Which official pages are watched (lib/watch/pages.js), and which of them the app's own server
// cannot read. No imports beyond the Sources sheet, so the reader that runs on GitHub's machines
// (scripts/watch.mjs) uses the same list without installing anything.

import { loadSources, sheetList } from "../sources.js";

// {year} in an address is the current year (Ontario starts a new page every January).
export const PAGES = [
  { id: "ircc-notices", name: "IRCC · Notices", url: "https://www.canada.ca/en/immigration-refugees-citizenship/news/notices.html", mode: "rows" },
  {
    id: "ircc-pdu",
    name: "IRCC · Program delivery updates",
    // the page fills its table from this file; the page's own HTML holds no rows
    url: "https://www.canada.ca/content/dam/ircc/documents/json/pdi/pdu-en.json",
    mode: "json",
  },
  {
    // "The Minister will make an announcement…": the heads-up the fastest accounts read to have
    // their post ready (Hamed, Dec 3 2026). The news ingest drops these on purpose, since there is
    // nothing in them to write a script from; here one is a card that says an announcement is coming.
    id: "ircc-advisories",
    name: "IRCC · Media advisories",
    url: "https://api.io.canada.ca/io-server/gc/news/en/v2?dept=departmentofcitizenshipandimmigration&sort=publishedDate&orderBy=desc&pick=25&format=atom",
    mode: "atom",
    match: "media advisor",
    advisory: true,
  },
  { id: "oinp", name: "Ontario · OINP updates", url: "https://www.ontario.ca/page/{year}-ontario-immigrant-nominee-program-updates", mode: "sections" },
  { id: "bcpnp", name: "British Columbia · BC PNP news", url: "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/news", mode: "sections" },
  { id: "aaip", name: "Alberta · AAIP updates", url: "https://www.alberta.ca/aaip-updates", mode: "sections" },
];

// The reader's file: one force-pushed commit on its own branch (the harvest owns harvest-data).
export const READER_URL = "https://raw.githubusercontent.com/yusugimoto7/Transcipr-generator/watch-data/watch.json";

const year = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric" }).format(new Date());

function slug(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

// canada.ca is the one site here that has refused the app's server before (the ideas harvest
// reads its pages on GitHub's machines for that reason, lib/ideas/signals.js). These pages are
// asked for directly first; when that fails the app takes what the reader on GitHub's machines
// last found (scripts/watch.mjs), so one blocked address never silences IRCC's pages.
export function needsReader(url) {
  try {
    return /(^|\.)(canada\.ca|gc\.ca)$/i.test(new URL(url).hostname);
  } catch (_) {
    return false;
  }
}

// The Sources sheet's rows of section News, type watch, once it lists any; else PAGES.
export function watchPages() {
  const sheet = sheetList("watch");
  const list = sheet
    ? sheet
        .filter((r) => /^https?:\/\//i.test(String(r.link || "").trim()))
        .map((r) => ({
          // `id=…` in the note keeps a page's memory when its row is renamed (and the built-in pages'
          // memory from before they were rows)
          id: (String(r.note || "").match(/\bid=([a-z0-9-]+)/i) || [])[1] || slug(r.name || r.link),
          name: String(r.name || r.link).trim(),
          url: String(r.link).trim(),
          mode: String(r.subject || "").trim().toLowerCase() || "auto",
          // match=… : rows, only links whose address holds it; atom, only that category (a dot for a space)
          match: (String(r.note || "").match(/\bmatch=(\S+)/) || [])[1] || "",
          ...(/advisor/i.test(`${r.name} ${r.note}`) ? { advisory: true } : {}),
        }))
    : PAGES;
  const y = year();
  return list.map((p) => ({ ...p, url: p.url.replace(/\{year\}/g, y), year: Number(y) }));
}

export async function loadWatchPages() {
  await loadSources().catch(() => {});
  return watchPages();
}

export function watchFromSheet() {
  return !!sheetList("watch");
}

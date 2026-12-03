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
    url: "https://www.canada.ca/en/immigration-refugees-citizenship/corporate/publications-manuals/operational-bulletins-manuals.html",
    mode: "rows",
    match: "/operational-bulletins-manuals/updates/",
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

// canada.ca does not answer the app's server: every request from Render timed out on the first
// day of the watch (Dec 3 2026), as the ideas harvest had found before (lib/ideas/signals.js).
// GitHub's machines are answered, so these pages are read there and the app takes the result.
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
          id: slug(r.name || r.link),
          name: String(r.name || r.link).trim(),
          url: String(r.link).trim(),
          mode: String(r.subject || "").trim().toLowerCase() || "auto",
          match: (String(r.note || "").match(/match=(\S+)/) || [])[1] || "",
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

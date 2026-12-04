// Draws the team is told about the moment the official figures are out (Hamed, Dec 3 2026: «اونهایی
// که می‌خوام حتماً بلافاصله خبردار بشم: اکسپرس اینتری، هر درای OINP و BC PNP»; no other province's).
//
// Express Entry rounds and BC PNP draws never become topic cards (the brand covers draws through
// the draws poster), so the lanes do not carry them. Here the draws poster's own collectors are
// asked every DRAW_ALERT_MINUTES (default 5): IRCC's rounds file and the BC PNP invitations page.
// A draw not seen before is a notification with the official figures, nothing else: no card and no
// model. It posts nothing anywhere; publishing draws stays with the draws poster (DRAWS_AUTORUN).
// Ontario's draws are told through the official pages watch and the desk, which read OINP's page.
//
// What was told is kept on editing-data (alerts/draws.json) and named to the desk, so a post about
// the same draw an hour later is not told again.

import { collectAll } from "../draws/sources/index.js";
import { deskRemember } from "./desk.js";

const STORE_PATH = "alerts/draws.json";
const NAMES = {
  "express-entry": ["اکسپرس اینتری", "Express Entry"],
  "bcpnp-skills": ["BC PNP", "BC PNP"],
  "bcpnp-entrepreneur": ["BC PNP · کارآفرینی", "BC PNP · Entrepreneur"],
};

// BC PNP's Skills Immigration draws, read from WelcomeBC's own page (Hamed, Dec 4 2026: the draw
// of Dec 3 stood on the page for three hours and nothing was told). The draws poster reads that
// page through an Apps Script router that keeps its last answer for hours, which is fine for a
// post and useless for "within five minutes". Same key as the router's item, so whichever sees a
// draw first tells it once.
const BC_PAGE = "https://www.welcomebc.ca/immigrate-to-b-c/about-the-bc-provincial-nominee-program/invitations-to-apply";
const BC_DATE = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d\d$/;
export function bcSkillsFromPage(html) {
  const text = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/\s+/g, " ").trim();
  const from = html.search(/Skills Immigration invitations/i);
  if (from < 0) return null;
  const table = (html.slice(from).match(/<table\b[\s\S]*?<\/table>/i) || [])[0];
  if (!table) return null;
  let date = "";
  const streams = [];
  for (const row of table.match(/<tr\b[\s\S]*?<\/tr>/gi) || []) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => text(c[1]));
    if (!cells.length) continue;
    if (BC_DATE.test(cells[0])) {
      if (date) break; // the next date is the draw before
      date = cells.shift();
    }
    if (!date || cells.length < 4) continue; // a continuation line of the row above
    streams.push({ name: cells[0], score: cells[cells.length - 2], itas: cells[cells.length - 1] });
  }
  if (!date || !streams.length) return null;
  const lines = streams.map((s) => `${s.name}: ${s.itas} · ${/^\d+$/.test(s.score) ? "min " + s.score : s.score}`);
  return { program: "bcpnp-skills", dedupKey: `bcpnp-skills::${date}`, x: `BC PNP\n${date}\n${lines.join("\n")}`, record: { name: `Skills Immigration, ${date}: ${streams.map((s) => s.name).join(", ")}`, size: streams.map((s) => s.itas).join(" + "), crs: streams.map((s) => s.score).join(" / ") } };
}
async function bcSkillsDirect() {
  const res = await fetch(BC_PAGE, { headers: { "User-Agent": "Mozilla/5.0 (compatible; SugimotoTopicBot/1.0; +https://sugimotovisa.com)", Accept: "text/html" }, signal: AbortSignal.timeout(20000), cache: "no-store" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const item = bcSkillsFromPage(await res.text());
  if (!item) throw new Error("the draws table was not found on the page");
  return item;
}

const S = globalThis.__sugimotoDrawAlerts || (globalThis.__sugimotoDrawAlerts = { seen: {}, loaded: false, sha: null, lastPoll: 0, polling: null, lastError: "", log: [] });
const num = (name, dflt) => Number(process.env[name]) || dflt;

async function store() {
  try {
    const m = await import("../editing/store.js");
    return m.storeConfigured() ? m : null;
  } catch (_) {
    return null;
  }
}

export async function pollDrawAlerts({ force = false } = {}) {
  if (process.env.DRAW_ALERTS === "off") return drawAlertsStatus();
  if (S.polling) return S.polling;
  const every = Math.max(3, num("DRAW_ALERT_MINUTES", 5)) * 60 * 1000;
  if (!force && S.lastPoll && Date.now() - S.lastPoll < every - 30 * 1000) return drawAlertsStatus();
  S.polling = (async () => {
    try {
      const st = await store();
      if (!S.loaded && st) {
        const cur = await st.get(STORE_PATH).catch(() => null);
        if (cur && cur.data) {
          S.sha = cur.sha;
          S.seen = cur.data.seen || {};
        }
        S.loaded = true;
      }
      const { items, errors } = await collectAll({ only: ["express-entry", "bcpnp"] });
      S.lastError = errors.map((e) => `${e.source}: ${e.error}`).join("; ").slice(0, 200);
      try {
        items.unshift(await bcSkillsDirect());
        S.bcDirect = new Date().toISOString();
      } catch (e) {
        S.lastError = `${S.lastError ? S.lastError + "; " : ""}BC PNP page: ${String(e.message || e).slice(0, 80)}`;
        if (!S.saidBc || Date.now() - S.saidBc > 3600000) {
          S.saidBc = Date.now();
          console.log("[draw alerts] BC PNP page not read:", String(e.message || e).slice(0, 120));
        }
      }
      const fresh = [];
      let dirty = false;
      for (const it of items) {
        if (!NAMES[it.program] || !it.dedupKey) continue;
        const key = `${it.program}::${it.dedupKey}`;
        if (S.seen[key]) continue;
        // The first time a program answers, its latest draw is only remembered: it is not new.
        const first = !Object.keys(S.seen).some((k) => k.startsWith(it.program + "::"));
        S.seen[key] = Date.now();
        dirty = true;
        if (!first) fresh.push({ it, key });
      }
      if (dirty && st) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await st.put(STORE_PATH, { updated: new Date().toISOString(), seen: S.seen }, S.sha, "app: draw alerts");
            const cur = await st.get(STORE_PATH).catch(() => null);
            S.sha = cur ? cur.sha : null;
            break;
          } catch (_) {
            const cur = await st.get(STORE_PATH).catch(() => null);
            S.sha = cur ? cur.sha : null;
          }
        }
      }
      if (fresh.length) {
        const [{ notify }, { allUsers }, { accessOf }] = await Promise.all([import("../push/index.js"), import("../editing/auth.js"), import("../editing/access.js")]);
        const people = (await allUsers().catch(() => [])).filter((u) => u && u.active !== false && accessOf(u).includes("topics")).map((u) => u.id);
        for (const { it, key } of fresh) {
          const name = NAMES[it.program];
          // the collector's own short text: the official date, category, invitations and score
          const body = String(it.x || "").split("\n").filter((l) => l && !/^https?:/.test(l.trim())).slice(1).join("\n");
          await notify(people, { title: [`قرعه‌کشی تازه · ${name[0]}`, `New draw · ${name[1]}`], body: [body, body], url: "/", tag: "urgent-draw-" + key.replace(/[^a-z0-9]+/gi, "-") }, { team: false }).catch(() => {});
          const r = it.record || {};
          await deskRemember({ headline: `${name[1]} draw: ${r.name || ""}, ${r.size || "?"} invitations, minimum score ${r.crs || "?"}`, source: "official draw data", key }).catch(() => {});
          console.log("[draw alerts] told:", name[1], "|", body.replace(/\n/g, " · ").slice(0, 160));
          S.log = [{ at: new Date().toISOString(), program: it.program, text: body.slice(0, 200) }, ...S.log].slice(0, 20);
        }
      }
    } catch (e) {
      S.lastError = String(e.message || e).slice(0, 200);
      console.log("[draw alerts] failed:", S.lastError);
    }
    S.lastPoll = Date.now();
    return drawAlertsStatus();
  })().finally(() => (S.polling = null));
  return S.polling;
}

export function drawAlertsStatus() {
  return { enabled: process.env.DRAW_ALERTS !== "off", router: !!process.env.DRAWS_ROUTER_URL, last_poll: S.lastPoll ? new Date(S.lastPoll).toISOString() : "", programs: [...new Set(Object.keys(S.seen).map((k) => k.split("::")[0]))], bc_page_read: S.bcDirect || "", error: S.lastError, told: S.log };
}

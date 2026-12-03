import { deskStatus } from "../../../lib/alerts/desk";
import { pollNewsLane, newsLaneStatus } from "../../../lib/news-lane";
import { pollMailLane, mailLaneStatus } from "../../../lib/mail-lane";
import { drawAlertsStatus } from "../../../lib/alerts/draws";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The urgent desk's health (lib/alerts/desk.js) with the two lanes that have no page of their own:
// what the team was told in the last three days, what the desk judged and why, the outlets' feeds
// at the last read, and the labelled mail. ?poll=1 reads the feeds and the mail now; ?json=1 = data.
// (The official pages are at /api/watch, the followed accounts at /api/social-lane.)
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
const hm = (v) => (v ? new Date(v).toISOString().slice(5, 16).replace("T", " ") : "—");

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  if (q.get("poll") === "1") await Promise.all([pollNewsLane({ reason: "by hand", force: true }), pollMailLane({ reason: "by hand", force: true })]);
  const desk = await deskStatus();
  const news = newsLaneStatus();
  const mail = mailLaneStatus();
  const draws = drawAlertsStatus();
  if (q.get("json") === "1") return Response.json({ desk, news, mail, draws }, { headers: { "Cache-Control": "no-store" } });
  const sent = desk.sent.map((x) => `<tr><td>${esc(hm(x.at))}</td><td>${esc(x.source)}</td><td><span dir="auto">${esc(x.title_fa)}</span><br><span class="dim">${esc(x.headline)}</span></td></tr>`).join("");
  const judged = desk.judged
    .slice(0, 40)
    .map((x) => `<tr><td>${esc(hm(x.at))}</td><td>${x.urgent ? (x.same ? "↺ already told" : "<b>urgent</b>") : "—"}</td><td>${esc(x.title)}<br><span class="dim">${esc(x.source)}${x.why ? " · " + esc(x.why) : ""}</span></td></tr>`)
    .join("");
  const feeds = news.feeds.map((f) => `<tr><td>${f.ok ? "✅" : "❌"}</td><td>${esc(f.name)}</td><td>${f.ok ? f.count + " reports" : esc(f.error)}</td></tr>`).join("");
  const reads = news.log
    .filter((l) => l.fresh || l.made)
    .slice(0, 15)
    .map((l) => `<tr><td>${esc(hm(l.at))}</td><td>${l.fresh} new</td><td>${l.urgent} urgent · <b>${l.made}</b> cards · ${esc(Object.entries(l.skipped || {}).map(([k, v]) => `${k} ${v}`).join(" · "))}</td></tr>`)
    .join("");
  const mailLine = !mail.mailbox
    ? "the mailbox is not set up (GMAIL_USER, GMAIL_APP_PASSWORD)"
    : !mail.enabled
      ? "off"
      : mail.label_found === false
        ? `<span class="err">no label «${esc(mail.label)}» in the mailbox: make it in Gmail and put a mail under it</span>`
        : `label «${esc(mail.label)}»${mail.label_found ? " found" : ""} · read every ${mail.every_minutes} min · last ${esc(hm(mail.last_poll))} UTC · ${mail.cards} cards kept`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sugimoto — Urgent desk</title><style>
body{margin:0;background:#f6f7f9;color:#121a24;font-family:Inter,system-ui,sans-serif;padding:18px;max-width:880px}
h1{font-size:19px;margin:0 0 4px}h3{font-size:15px;margin:20px 0 6px}.sub{font-size:13px;color:#5b6675;margin-bottom:14px;line-height:1.6}
table{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #e6e8ec;border-radius:12px;overflow:hidden}
td{padding:7px 9px;border-bottom:1px solid #eef0f3;vertical-align:top}td:first-child{white-space:nowrap}
a{color:#0e8a99}.err{color:#b42318}.dim{color:#7a8594;font-size:12px}
</style></head><body>
<h1>Urgent desk</h1>
<div class="sub">${desk.enabled ? "On" : "Off (no writing model, or URGENT_ALERTS=off)"} · told today: <b>${desk.today.sent}</b> of at most ${desk.today.limit}${desk.error ? ` · <span class="err">${esc(desk.error)}</span>` : ""}<br>
Outlets' feeds: ${news.enabled ? `every ${news.every_minutes} min, last ${esc(hm(news.last_poll))} UTC, ${news.today.cards} urgent cards today` : "off"}${news.error ? ` · <span class="err">${esc(news.error)}</span>` : ""}<br>
Mail: ${mailLine}${mail.error ? ` · <span class="err">${esc(mail.error)}</span>` : ""}<br>
Draws told at once (Express Entry, BC PNP; Ontario's through the official pages): ${draws.enabled ? `watching ${esc(draws.programs.join(", ") || "nothing yet")}, last ${esc(hm(draws.last_poll))} UTC${draws.router ? "" : ' · <span class="err">BC PNP needs DRAWS_ROUTER_URL</span>'}` : "off"}${draws.error ? ` · <span class="err">${esc(draws.error)}</span>` : ""}<br>
<a href="/api/watch">Official pages</a> · <a href="/api/social-lane">Followed accounts</a> · <a href="?poll=1">Read the feeds and the mail now</a> · <a href="?json=1">JSON</a></div>
<h3>What the team was told (last three days)</h3><table>${sent || "<tr><td colspan=3>nothing yet</td></tr>"}</table>
<h3>What the desk judged</h3><table>${judged || "<tr><td colspan=3>—</td></tr>"}</table>
<h3>Outlets' feeds at the last read</h3><table>${feeds || "<tr><td colspan=3>not read yet</td></tr>"}</table>
<h3>Reads that found something new</h3><table>${reads || "<tr><td colspan=3>—</td></tr>"}</table>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

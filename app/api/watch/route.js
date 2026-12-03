import { pollWatch, watchStatus, watchCards } from "../../../lib/watch/pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The official-pages watch's health (lib/watch/pages.js): which pages are read, when each last
// answered, how many entries it holds and its newest one, what became a card. ?poll=1 reads the
// pages now; ?json=1 gives the same as data.
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
const hm = (iso) => (iso ? iso.slice(5, 16).replace("T", " ") : "—");

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  if (q.get("poll") === "1") await pollWatch({ reason: "by hand", force: true });
  const st = watchStatus();
  const cards = watchCards().slice(0, 40);
  if (q.get("json") === "1") return Response.json({ ...st, cards }, { headers: { "Cache-Control": "no-store" } });
  const pages = st.pages
    .map((p) => {
      const l = p.last;
      const mark = !l ? "…" : !l.ok ? "❌" : l.error ? "⚠️" : "✅";
      const what = !l ? "not read yet" : !l.ok ? esc(l.error) : l.error ? esc(l.error) : l.unchanged ? `unchanged since the last read${l.newest ? ` · newest: ${esc(l.newest)}` : ""}` : `${l.entries} entries · newest: ${esc(l.newest)}`;
      return `<tr><td>${mark}</td><td><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a><br><span class="dim">${esc(p.mode)} · ${p.seen} remembered · last read ${esc(hm(l && l.at))} UTC</span></td><td>${what}</td></tr>`;
    })
    .join("");
  const reads = st.log
    .filter((l) => l.changed || l.fresh || l.made)
    .slice(0, 20)
    .map(
      (l) =>
        `<tr><td>${esc(hm(l.at))}</td><td>${esc(l.reason)}</td><td>${l.changed} / ${l.fresh}</td><td><b>${l.made}</b></td><td>${esc(
          Object.entries(l.skipped || {})
            .map(([k, v]) => `${k} ${v}`)
            .join(" · ")
        )}${l.unanswered ? ` · unanswered ${l.unanswered}` : ""}</td></tr>`
    )
    .join("");
  const list = cards
    .map((c) => `<li><span dir="auto"><b>${esc(c.title_fa)}</b></span> — ${esc(c.source_name)} · ${esc(c.date)}${c.grounding === "headline" ? " · headline only" : ""}<br><span class="dim">${esc(c.source_title)}</span></li>`)
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sugimoto — Official pages</title><style>
body{margin:0;background:#f6f7f9;color:#121a24;font-family:Inter,system-ui,sans-serif;padding:18px;max-width:860px}
h1{font-size:19px;margin:0 0 4px}h3{font-size:15px;margin:20px 0 6px}.sub{font-size:13px;color:#5b6675;margin-bottom:14px;line-height:1.6}
table{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #e6e8ec;border-radius:12px;overflow:hidden}
td{padding:7px 9px;border-bottom:1px solid #eef0f3;vertical-align:top}td:first-child{white-space:nowrap}
a{color:#0e8a99}ul{font-size:13px;line-height:1.7;padding-left:18px}.err{color:#b42318}.dim{color:#7a8594;font-size:12px}
</style></head><body>
<h1>Official pages watch</h1>
<div class="sub">${st.enabled ? `On, every ${st.every_minutes} minutes` : "Off (no writing model, or OFFICIAL_WATCH=off)"} · pages from ${st.from_sheet ? "the Sources sheet (type watch)" : "the list in the code"} · last read ${esc(st.last_poll ? hm(st.last_poll) + " UTC" : "never")}${st.polling ? " (reading now)" : ""}<br>
Today (${esc(st.today.date || "—")}): <b>${st.today.cards}</b> cards · ${st.cards} kept (14 days)${st.error ? `<br><span class="err">${esc(st.error)}</span>` : ""}<br>
An entry becomes a card only when the page itself dates it within the last four days; the team is notified when it does.<br>
<a href="?poll=1">Read the pages now</a> · <a href="?json=1">JSON</a></div>
<h3>Pages</h3><table>${pages || "<tr><td>—</td><td colspan=2>none</td></tr>"}</table>
<h3>Reads that found a change</h3><div class="sub">pages changed / new entries · cards made · what the rest were</div><table>${reads || "<tr><td colspan=5>—</td></tr>"}</table>
<h3>Latest cards</h3><ul>${list || "<li>—</li>"}</ul>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

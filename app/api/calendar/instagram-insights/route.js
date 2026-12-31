import crypto from "crypto";
import { guard } from "../../../../lib/editing/auth";
import { pageInsights, INSIGHT_PAGES } from "../../../../lib/calendar/channels/instagram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The three Instagram pages' own figures, for the leads dashboard (an Apps Script outside this app; Hamed,
// Dec 31 2026). Read through the pages' tokens from «Sign in with Instagram» in Settings → Connections,
// which never leave this server. Open in access.js: the dashboard sends Authorization: Bearer
// <INSIGHTS_READ_TOKEN>; the signed-in admin may open it in a browser to check it. Read-only.
//   ?days=1..30 (default 7)   the window, ending at the start of today (UTC)
//   ?page=canada|eu|alt       one page only (default all three)
function allowed(request) {
  const want = process.env.INSIGHTS_READ_TOKEN || "";
  const got = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (want.length < 16 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const j = (o, status = 200) => Response.json(o, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request) {
  if (!allowed(request)) {
    const g = await guard(request, { admin: true });
    if (g.res) return g.res;
  }
  const q = new URL(request.url).searchParams;
  const days = q.get("days") || 7;
  const one = q.get("page");
  const pages = one ? INSIGHT_PAGES.filter((p) => p === one) : INSIGHT_PAGES;
  if (!pages.length) return j({ error: "page must be one of " + INSIGHT_PAGES.join(", ") }, 400);
  const out = await Promise.all(pages.map((p) => pageInsights(p, { days }).catch((e) => ({ page: p, error: String(e.message || e) }))));
  return j({ pages: out });
}

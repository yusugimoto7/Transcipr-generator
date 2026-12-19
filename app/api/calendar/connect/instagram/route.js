import { guard, json } from "../../../../../lib/editing/auth";
import { makeState } from "../../../../../lib/calendar/connections";
import { appUrl } from "../../../../../lib/calendar/media";
import { loginReady, loginUrl, LOGIN_PATH } from "../../../../../lib/calendar/channels/instagram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin only: ?page=canada|eu|alt sends Hamed to Instagram's own sign-in, which comes back to the
// callback with a code the server turns into that page's token (no pop-up from Meta's dashboard).
export async function GET(request) {
  const g = await guard(request, { admin: true });
  if (g.res) return g.res;
  if (!loginReady()) return json({ error: "set IG_APP_ID and IG_APP_SECRET on Render first" }, 400);
  const page = new URL(request.url).searchParams.get("page") || "";
  if (!["canada", "eu", "alt"].includes(page)) return json({ error: "unknown Instagram page" }, 400);
  return Response.redirect(loginUrl(appUrl(request) + LOGIN_PATH, makeState(g.user.id, { page })), 302);
}

import { guard, json } from "../../../../lib/editing/auth";
import { setToken } from "../../../../lib/calendar/channels/instagram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin only. POST { page: "canada" | "eu" | "alt", token }: a new Instagram access token for one page,
// checked against Instagram before it is kept (lib/calendar/channels/instagram.js setToken), so a token
// Meta cancelled can be replaced from the calendar instead of Render.
export async function POST(request) {
  const g = await guard(request, { admin: true });
  if (g.res) return g.res;
  try {
    const body = await request.json().catch(() => ({}));
    const username = await setToken(String(body.page || ""), body.token);
    return json({ ok: true, username });
  } catch (e) {
    return json({ error: String(e.message || e) }, 400);
  }
}

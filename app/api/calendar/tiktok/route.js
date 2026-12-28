import { guard, json } from "../../../../lib/editing/auth";
import { creatorInfo } from "../../../../lib/calendar/channels/tiktok";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The connected TikTok account as TikTok describes it now (name, picture, who may see its posts, the
// interactions it allows, its longest video), read each time a post's TikTok settings are shown, as
// TikTok's content sharing guidelines ask. Anyone who may write posts may read it.
export async function GET(request) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    return json({ creator: await creatorInfo() });
  } catch (e) {
    const msg = String(e.message || e);
    // TikTok answers this way when the account has posted too much for now: the post must wait
    const busy = /spam_risk|too_many|reached_active_user_cap|rate_limit/i.test(msg);
    return json({ error: msg, busy }, /not connected/i.test(msg) ? 409 : 502);
  }
}

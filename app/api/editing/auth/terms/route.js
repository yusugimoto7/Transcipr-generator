import { currentUser, json } from "../../../../../lib/editing/auth";
import { update } from "../../../../../lib/editing/store";
import { TERMS_VERSION } from "../../../../../lib/legal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A signed-in person agreeing to the Privacy Policy and the Terms (YouTube API compliance, Dec 29
// 2026): kept on their account with the version and the moment, so it is asked once per version.
export async function POST(request) {
  let user;
  try {
    user = await currentUser(request);
  } catch (_) {
    return json({ error: "the server did not answer for a moment; try again" }, 503);
  }
  if (!user) return json({ error: "sign in first" }, 401);
  const body = await request.json().catch(() => ({}));
  if (body.agree !== true) return json({ error: "tick the box to agree" }, 400);
  const terms = { version: TERMS_VERSION, at: Date.now() };
  await update(`users/${user.id}.json`, (u) => ({ ...u, terms }), `app: terms agreed ${user.id}`);
  return json({ ok: true, terms });
}

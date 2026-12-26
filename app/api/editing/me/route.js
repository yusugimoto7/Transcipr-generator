import { editingEnabled, currentUser, publicUser, json } from "../../../../lib/editing/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  if (!editingEnabled()) return json({ enabled: false, user: null });
  let user;
  try {
    user = await currentUser(request);
  } catch (_) {
    return json({ error: "the server did not answer for a moment" }, 503);
  }
  return json({ enabled: true, user: publicUser(user) });
}

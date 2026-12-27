import { guard } from "../../../../../../lib/editing/auth";
import { readState } from "../../../../../../lib/calendar/connections";
import { appUrl } from "../../../../../../lib/calendar/media";
import { finishLogin, LOGIN_PATH } from "../../../../../../lib/calendar/channels/instagram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const g = await guard(request, { admin: true });
  const back = (msg) => Response.redirect(`${appUrl(request)}/settings?connected=${encodeURIComponent(msg)}#connections`, 302);
  if (g.res) return back("sign in as the admin first");
  const q = new URL(request.url).searchParams;
  const st = readState(q.get("state"));
  if (!st || st.uid !== g.user.id || !st.page) return back("the sign-in link expired; try again");
  if (q.get("error")) return back(`Instagram: ${q.get("error_description") || q.get("error_reason") || q.get("error")}`);
  try {
    const username = await finishLogin(st.page, q.get("code"), appUrl(request) + LOGIN_PATH);
    return back(`Instagram @${username} connected`);
  } catch (e) {
    return back(String(e.message || e));
  }
}

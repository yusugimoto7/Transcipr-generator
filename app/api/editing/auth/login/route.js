import { LANG_COOKIE, normLang, Lfor } from "../../../../../lib/i18n";
import { record } from "../../../../../lib/activity";
import { update } from "../../../../../lib/editing/store";
import { hasAgreed, TERMS_VERSION } from "../../../../../lib/legal";
import { editingEnabled, findByEmail, checkPassword, createUser, sessionCookie, publicUser, json, normEmail, loginLocked, loginFailed, loginOk, allUsers } from "../../../../../lib/editing/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  if (!editingEnabled()) return json({ error: Lfor(request)("حساب‌ها و تدوین ویدیو هنوز روشن نشده‌اند", "Video Editing is not switched on yet") }, 503);
  const body = await request.json().catch(() => ({}));
  const email = normEmail(body.email);
  const password = String(body.password || "");
  if (!email || !password) return json({ error: Lfor(request)("ایمیل و رمز عبورت را وارد کن", "enter your email and password") }, 400);
  if (loginLocked(email)) return json({ error: Lfor(request)("تلاش‌ها زیاد شد؛ ۱۵ دقیقه صبر کن", "too many attempts; wait 15 minutes") }, 429);
  try {
    let user = await findByEmail(email);
    // First login of the admin: the account is created from ADMIN_EMAIL + ADMIN_BOOTSTRAP_PASSWORD,
    // only while no admin exists yet.
    if (!user && email === normEmail(process.env.ADMIN_EMAIL) && process.env.ADMIN_BOOTSTRAP_PASSWORD &&
        password === process.env.ADMIN_BOOTSTRAP_PASSWORD && !(await allUsers()).some((u) => u.role === "admin")) {
      user = await createUser({ name: "Hamed", email, password, role: "admin", created_by: "bootstrap" });
    }
    if (!user || !user.active || !checkPassword(password, user.hash)) {
      loginFailed(email);
      return json({ error: Lfor(request)("ایمیل یا رمز عبور اشتباه است", "wrong email or password") }, 401);
    }
    loginOk(email);
    // The Privacy Policy and the Terms are agreed to before the first use (YouTube API compliance,
    // Dec 29 2026): the sign-in page's box, kept on the account with its version.
    if (!hasAgreed(user)) {
      if (body.agree !== true) return json({ error: Lfor(request)("برای ورود باید سیاست حریم خصوصی و شرایط استفاده را بپذیری", "to sign in, agree to the Privacy Policy and the Terms"), need_terms: true }, 428);
      const terms = { version: TERMS_VERSION, at: Date.now() };
      user = await update(`users/${user.id}.json`, (u) => ({ ...u, terms }), `app: terms agreed ${user.id}`);
    }
    record({ uid: user.id, method: "POST", path: "/api/editing/auth/login" });
    const headers = new Headers({ "Cache-Control": "no-store" });
    headers.append("Set-Cookie", await sessionCookie(user));
    // The language chosen on the account follows the person to this device.
    if (user.lang) headers.append("Set-Cookie", `${LANG_COOKIE}=${normLang(user.lang)}; Path=/; Max-Age=${365 * 86400}; SameSite=Lax`);
    return Response.json({ user: publicUser(user) }, { status: 200, headers });
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}

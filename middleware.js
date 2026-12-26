import { Lfor } from "./lib/i18n";
import { NextResponse } from "next/server";
import { COOKIE, TICKET, TICKET_MINUTES, SESSION_DAYS, readSession, readTicket, readStaleTicket, renewSession, sessionSecret } from "./lib/editing/session";
import { sectionOf, isPublishing, homeOf, SECTION_NAMES } from "./lib/editing/access";
import { worthLogging } from "./lib/activity-filter";

// One login for the whole app. Video Editing, the content calendar and the Team page always need
// it (once the section is switched on). The Topic Engine itself needs it only with APP_LOGIN=all;
// without that setting it stays open exactly as before.
//
// Who may open what comes from a short-lived access ticket the server signs from the stored account
// (lib/editing/access.js, /api/editing/auth/ticket). Machine callers (Telegram, the video workflow,
// the draws cron, the publishing clock, Instagram's media fetches) are listed as open in access.js
// and carry their own secrets.

async function ticketFor(req, uid) {
  const ax = await readTicket(req.cookies.get(TICKET)?.value, uid);
  if (ax) return { ax, set: "" };
  // Renew from the stored account: one call every few minutes per person.
  // Straight to this server, not through the public address: no TLS redirect can drop the cookie.
  const base = process.env.PORT ? `http://127.0.0.1:${process.env.PORT}` : req.nextUrl.origin;
  const res = await fetch(base + "/api/editing/auth/ticket", { headers: { cookie: req.headers.get("cookie") || "" }, cache: "no-store" }).catch(() => null);
  if (res && res.status === 401) return null; // the account really is closed, or the password changed
  const d = res && res.ok ? await res.json().catch(() => null) : null;
  if (d && Array.isArray(d.ax)) return { ax: d.ax, set: d.ticket };
  // The server could not say (a restart after a deploy, GitHub busy): this is no reason to sign anyone
  // out. The last ticket's access stands until the next renewal; with none, the page asks to retry.
  const stale = await readStaleTicket(req.cookies.get(TICKET)?.value, uid);
  return stale ? { ax: stale, set: "" } : { busy: true };
}

// The activity log (lib/activity.js): an action or a page a signed-in person opened is handed to
// /api/activity on this server, after the answer, so nobody waits for it.
function logActivity(req, event, uid) {
  const { pathname } = req.nextUrl;
  // A move inside the app (and every link the router loads ahead) carries next-url; Next.js removes the
  // header that says which of the two it is before this runs, so the page reports the pages it really
  // shows itself (app/ActivityPing.jsx) and only full page loads are counted here.
  const prefetch = !!(req.headers.get("next-url") || req.headers.get("next-router-prefetch") || req.headers.get("purpose") === "prefetch");
  if (!worthLogging(req.method, pathname, { prefetch })) return;
  const base = process.env.PORT ? `http://127.0.0.1:${process.env.PORT}` : req.nextUrl.origin;
  const p = fetch(base + "/api/activity", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + sessionSecret() },
    body: JSON.stringify({ uid, method: req.method, path: pathname }),
  }).catch(() => {});
  if (event && event.waitUntil) event.waitUntil(p);
}

export async function middleware(req, event) {
  const { pathname, search } = req.nextUrl;
  const section = sectionOf(pathname, search);
  if (section === "open") return NextResponse.next();
  const all = process.env.APP_LOGIN === "all";
  if (section === "topics" && !all) return NextResponse.next();
  if (!sessionSecret()) return NextResponse.next(); // accounts off: those pages say so

  const api = pathname.startsWith("/api/");
  const signIn = () => {
    if (api) return NextResponse.json({ error: "sign in again" }, { status: 401 });
    const url = new URL("/editing/login", req.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  };
  const s = await readSession(req.cookies.get(COOKIE)?.value);
  if (!s || s.t) return signIn();
  // renewed once a day while used, so a person who keeps using the app is never signed out
  const renewed = await renewSession(s).catch(() => "");
  const keep = (res) => {
    if (renewed) res.cookies.set(COOKIE, renewed, { path: "/", httpOnly: true, sameSite: "lax", maxAge: SESSION_DAYS * 86400, secure: process.env.NODE_ENV === "production" });
    return res;
  };
  if (s.mc && !api && pathname !== "/editing/password") return NextResponse.redirect(new URL("/editing/password", req.url));
  if (section === "any") {
    logActivity(req, event, s.uid);
    return keep(NextResponse.next());
  }

  const t = await ticketFor(req, s.uid);
  if (!t) return signIn();
  if (t.busy) {
    if (api) return NextResponse.json({ error: Lfor(req)("سرور یه لحظه جواب نداد؛ دوباره امتحان کن", "the server did not answer for a moment; try again") }, { status: 503 });
    const msg = Lfor(req)("سرور در حال راه‌اندازیه، چند ثانیه دیگه خودش باز می‌شه…", "The server is starting, this page opens again in a few seconds…");
    return new NextResponse(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="4"><body style="font-family:sans-serif;padding:40px;text-align:center">${msg}</body>`, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "retry-after": "4" } });
  }
  const need = section;
  // The page is told the section's key and names it in the viewer's language (/no-access).
  const deny = (what) => {
    if (api) return NextResponse.json({ error: Lfor(req)(`حسابت به ${SECTION_NAMES[what][0]} دسترسی ندارد؛ از حامد بخواه`, `your account has no access to ${SECTION_NAMES[what][1]}; ask Hamed`) }, { status: 403 });
    const url = new URL(homeOf(t.ax), req.url);
    if (url.pathname === pathname) url.pathname = "/no-access";
    url.searchParams.set("denied", what);
    return NextResponse.redirect(url);
  };
  let res;
  if (!t.ax.includes(need)) res = deny(need);
  else if (all && isPublishing(pathname, req.method) && !t.ax.includes("publishing")) res = deny("publishing");
  else {
    res = NextResponse.next();
    logActivity(req, event, s.uid);
  }
  if (t.set) {
    const secure = process.env.NODE_ENV === "production";
    // kept by the browser as long as the session, so a stale one is there when a renewal fails; it is
    // still renewed every few minutes, by the time signed inside it
    res.cookies.set(TICKET, t.set, { path: "/", httpOnly: true, sameSite: "lax", maxAge: SESSION_DAYS * 86400, secure });
  }
  return keep(res);
}

// Public static files (logo, fonts, the icons, the app manifest and the notification worker) load
// on the sign-in page too: a phone fetches the last three without the session cookie.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|icon-192.png|icon-512.png|manifest.webmanifest|sw.js|brand/|fonts/).*)"],
};

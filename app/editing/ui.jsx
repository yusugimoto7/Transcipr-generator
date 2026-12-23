"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import s from "./editing.module.css";
import NotificationBell from "../NotificationBell";
import { CalendarDays, Clapperboard, Languages, LogOut, Newspaper, Settings, Users } from "lucide-react";
import { L, chooseLang, getLang } from "../../lib/i18n";

// The bar's classes, for pages outside this folder that add their own buttons to it.
export { s as barStyles };

export { s };

// Pairs, read with L() when drawn (lib/i18n.js); statusName() gives the label.
export const STATUS = {
  queued: ["در انتظار شروع", "Waiting to start"],
  preparing: ["در حال پیاده‌سازی متن", "Transcribing"],
  deciding: ["در حال انتخاب برداشت‌ها", "Choosing takes"],
  rendering: ["در حال برش", "Cutting"],
  verifying: ["در حال بررسی برش", "Checking the cut"],
  review: ["آمادهٔ بازبینی", "Ready for review"],
  // the full-quality file is made here, its upload to Drive takes seconds (23 Dec 2026: 25.5 of 26 minutes were the encode)
  delivering: ["در حال ساخت فایل نهایی", "Making the final file"],
  approved: ["تأییدشده", "Approved"],
  // a stopped version keeps what it finished and continues from there (Hamed, 5 Nov 2026)
  failed: ["متوقف شد", "Stopped"],
};
export function statusName(status) {
  return STATUS[status] ? L(STATUS[status]) : status;
}
export const ACTIVE = ["queued", "preparing", "deciding", "rendering", "verifying", "delivering"];

export function api(path, opts) {
  return apiAt("/api/editing", path, opts);
}

// The team's data (accounts, projects, the calendar) is kept on GitHub. When GitHub itself is in
// trouble the server's words are «GitHub write 500», which told Hamed nothing when he added a member
// (Nov 25 2026): said as what it means and what to do.
const STORE_DOWN = /^GitHub (write|read|tree|blob) 5\d\d$/;
const STORE_DOWN_TEXT = ["سرویس GitHub، جایی که اطلاعات تیم و پروژه‌ها نگه داشته می‌شه، الان جواب نمی‌ده. مشکل از طرف خود GitHubه و چیزی ذخیره نشد؛ چند دقیقهٔ دیگه دوباره امتحان کن.", "GitHub, where the team's data is kept, is not answering right now. The trouble is on GitHub's side and nothing was saved; try again in a few minutes."];
export function plainError(text) {
  return STORE_DOWN.test(String(text || "").trim()) ? L(STORE_DOWN_TEXT) : text;
}

export async function apiAt(base, path, { method = "GET", body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
    window.location.href = "/editing/login?next=" + encodeURIComponent(window.location.pathname);
  }
  if (!res.ok || data.error) {
    const e = new Error(plainError(data.error) || L("مشکلی پیش آمد", "something went wrong") + " (" + res.status + ")");
    e.status = res.status;
    throw e;
  }
  return data;
}

export function useMe(skip = false) {
  const [state, setState] = useState({ loading: true, enabled: true, user: null });
  const load = useCallback(() => {
    if (skip) return;
    api("/me").then((d) => setState({ loading: false, enabled: d.enabled, user: d.user })).catch(() => setState({ loading: false, enabled: true, user: null }));
  }, []);
  useEffect(load, [load]);
  return state;
}

// English sentences that quote Farsi («…»): each quote is isolated so the island numbers and the
// English around it keep their order.
// A review preview from Drive, played by the device's own player (Hamed, 27 Oct 2026: on an iPhone
// Drive's embedded player drew its controls twice, one set over the video's middle, and none of them
// could be tapped). The preview is shared "anyone with the link", and Drive serves the file itself
// as video/mp4 with byte ranges, so a plain <video> can play and seek it. Drive's player stays the
// fallback for a file it will not stream (a large file gets a warning page instead).
export const driveFile = (id) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
export function DriveVideo({ id, embed, title, className, style, autoPlay = false }) {
  const [failed, setFailed] = useState(false);
  if (!id || failed) {
    return embed ? <iframe className={className} style={style} src={embed} allow="autoplay" title={title} /> : null;
  }
  return (
    <video
      className={className}
      style={{ display: "block", objectFit: "contain", background: "#000", ...style }}
      src={driveFile(id)}
      poster={`https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w800`}
      controls
      playsInline
      preload="metadata"
      autoPlay={autoPlay}
      onError={() => setFailed(true)}
      aria-label={title}
    />
  );
}

export function Mixed({ text }) {
  const parts = String(text || "").split(/(«[^»]*»)/);
  return (
    <>
      {parts.map((p, i) => (p.startsWith("«") ? <bdi key={i}>{p}</bdi> : <span key={i}>{p}</span>))}
    </>
  );
}

export function Pill({ status, label }) {
  return <span className={`${s.pill} ${s["s_" + status] || ""}`}>{label || statusName(status)}</span>;
}

export function fmt(sec) {
  if (sec === null || sec === undefined || isNaN(sec)) return "";
  const t = Math.max(0, Number(sec));
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
}

export function when(ts) {
  if (!ts) return "";
  // With the zone's name, so a time read in Vancouver and in Tehran is never confused.
  const d = new Date(ts);
  const abbr = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName");
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) + (abbr ? " " + abbr.value : "");
}

// Each person keeps one colour, as on Trello, so cards show at a glance who is on them.
const AVATAR_COLORS = ["#c9372c", "#e2483d", "#f97316", "#d97706", "#16a34a", "#0d9488", "#0284c7", "#2563eb", "#7c3aed", "#c026d3", "#db2777", "#475569"];
export function avatarColor(seed) {
  let h = 0;
  for (const ch of String(seed || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
export function initialsOf(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || "?";
}
export function Avatar({ user, size = 28, title }) {
  const name = (user && user.name) || "?";
  return (
    <span className={s.avatar} title={title || name} style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: avatarColor((user && user.id) || name) }}>
      {initialsOf(name)}
    </span>
  );
}

const APPS = [
  ["topics", "/", ["تاپیک انجین", "Topic Engine"], Newspaper],
  ["calendar", "/calendar", ["تقویم محتوا", "Content calendar"], CalendarDays],
  ["editing", "/editing", ["تدوین ویدیو", "Video Editing"], Clapperboard],
];

// The two languages, each written in itself so anyone can find their own.
export const LANG_CHOICES = [["fa", "فارسی"], ["en", "English"]];

// The bar itself, shared by every part of the app (the Topic Engine draws it too, with its own
// buttons in `actions`), so moving between parts never feels like changing apps.
export function AppBar({ me: given, actions = null }) {
  const own = useMe(!!given);
  const me = given || own;
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = (e) => !e.target.closest("[data-menu]") && setMenu(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu]);
  const logout = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/editing/login";
  };
  // The account's language wins on a device that still has another one (or none) in its cookie.
  useEffect(() => {
    const want = me.user && me.user.lang;
    if (want && want !== getLang()) chooseLang(want);
  }, [me.user]);
  const ax = (me.user && me.user.ax) || [];
  const apps = APPS.filter(([k]) => ax.includes(k));
  const current = path === "/" ? "topics" : path.startsWith("/calendar") ? "calendar" : path.startsWith("/editing") && !path.startsWith("/editing/team") && !path.startsWith("/editing/password") ? "editing" : "";
  const appLink = ([k, href, label, Icon]) => {
    const cls = `${s.app} ${current === k ? s.appOn : ""}`;
    return href === "/" ? (
      <a key={k} href={href} className={cls}>
        <Icon size={16} aria-hidden /> {L(label)}
      </a>
    ) : (
      <Link key={k} href={href} className={cls}>
        <Icon size={16} aria-hidden /> {L(label)}
      </Link>
    );
  };
  return (
    <header className={s.bar}>
        <a href={ax.includes("topics") ? "/" : current ? APPS.find(([k]) => k === current)[1] : "/"} className={s.logo} aria-label="Sugimoto Visa">
          <img src="/brand/logo-on-dark.png" alt="Sugimoto Visa" className={s.logoImg} />
          <img src="/brand/mark.png" alt="" aria-hidden className={s.logoMark} />
        </a>
        {me.user && <nav className={s.apps}>{apps.map(appLink)}</nav>}
        <span className={s.spacer} />
        {actions && <div className={s.actions}>{actions}</div>}
        {!me.user && !me.loading && (
          <button className={s.barBtn} onClick={() => chooseLang(getLang() === "fa" ? "en" : "fa")} title={L("زبان", "Language")}>
            <Languages size={16} aria-hidden /> {getLang() === "fa" ? "English" : "فارسی"}
          </button>
        )}
        {me.user && (
          <div className={s.account} data-menu>
            <NotificationBell btnClass={s.barBtn} menuClass={s.menu} itemClass={s.menuItem} onOpen={() => setMenu(false)} />
            {ax.includes("team") && (
              <Link href="/editing/team" className={`${s.barBtn} ${path === "/editing/team" ? s.appOn : ""}`} title={L("تیم: چه کسی به چه بخشی دسترسی دارد", "Team: who can open what")}>
                <Users size={16} aria-hidden /> <span className={s.wideOnly}>{L("تیم", "Team")}</span>
              </Link>
            )}
            <button className={s.me} onClick={() => setMenu((m) => !m)} aria-label={L("حساب و بخش‌ها", "Account and apps")} aria-expanded={menu}>
              <Avatar user={me.user} size={30} />
            </button>
            {menu && (
              <div className={s.menu} role="menu">
                <div className={s.menuHead}>
                  <Avatar user={me.user} size={36} />
                  <div style={{ minWidth: 0 }}>
                    <b>{me.user.name}</b>
                    <div className={s.muted} style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis" }}>{me.user.email}</div>
                  </div>
                </div>
                <div className={s.narrowOnly}>
                  {apps.map(([k, href, label, Icon]) => (
                    <a key={k} href={href} className={s.menuItem} role="menuitem">
                      <Icon size={16} aria-hidden /> {L(label)}
                    </a>
                  ))}
                  {ax.includes("team") && (
                    <a href="/editing/team" className={s.menuItem} role="menuitem">
                      <Users size={16} aria-hidden /> {L("تیم", "Team")}
                    </a>
                  )}
                </div>
                {/* language, notifications and password live on the Settings page (Hamed, Oct 27 2026) */}
                <Link href="/settings" className={s.menuItem} role="menuitem" onClick={() => setMenu(false)}>
                  <Settings size={16} aria-hidden /> {L("تنظیمات", "Settings")}
                </Link>
                <button className={`${s.menuItem} ${s.danger}`} onClick={logout} role="menuitem">
                  <LogOut size={16} aria-hidden /> {L("خروج", "Sign out")}
                </button>
              </div>
            )}
          </div>
        )}
    </header>
  );
}

// One bar for the whole app (one login): the parts this person may open, and their account.
export function Shell({ children, wide }) {
  const me = useMe();
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (!me.loading && me.enabled && !me.user) router.replace("/editing/login?next=" + encodeURIComponent(path));
    if (me.user && me.user.must_change && path !== "/editing/password") router.replace("/editing/password");
  }, [me, path, router]);
  const ax = (me.user && me.user.ax) || [];
  const current = path.startsWith("/editing") && !path.startsWith("/editing/team") && !path.startsWith("/editing/password") ? "editing" : "";
  const sub = current === "editing" && ax.includes("editing")
    ? [["/editing", ["پروژه‌ها", "Projects"]], ["/editing/new", ["پروژهٔ جدید", "New project"]], ["/editing/topics", ["موضوع‌های ضبط", "Topics to record"]], ...(me.user.role === "admin" ? [["/editing/lessons", ["درس‌ها", "Lessons"]]] : [])]
    : [];
  return (
    <div className={s.shell}>
      <AppBar me={me} />
      {sub.length > 0 && me.user && (
        <nav className={s.subnav}>
          {sub.map(([href, label]) => (
            <Link key={href} href={href} className={path === href ? s.subOn : ""}>
              {L(label)}
            </Link>
          ))}
        </nav>
      )}
      <main className={s.page} style={wide ? { maxWidth: "none" } : undefined}>
        {!me.enabled ? (
          <div className={s.card}>
            <p className={s.muted}>{L("حساب‌ها هنوز روشن نشده‌اند. مدیر EDITING_SESSION_SECRET و EDITING_GITHUB_TOKEN را روی سرور تنظیم می‌کند.", "Accounts are not switched on yet. The admin sets EDITING_SESSION_SECRET and EDITING_GITHUB_TOKEN on the server.")}</p>
          </div>
        ) : me.user ? (
          typeof children === "function" ? children(me.user) : children
        ) : (
          <p className={s.muted}>{L("در حال بارگذاری…", "Loading…")}</p>
        )}
      </main>
    </div>
  );
}

// «دوبله» on every card (Hamed, Nov 16 2026: "a button in every card to start dubbing it; a duplicate card
// is made and the dub starts after its settings are set"): New project on its Dub tab, filled in from this
// card. The new project continues the card's approved file (the cut first: a dub draws its own subtitles,
// so a file without burned-in ones is best), else its own video link; the language goes the other way.
// Nothing starts until «Start the dub» there, and this project is left as it is.
export function dubHref(p, files = []) {
  const ok = files.filter((x) => x.stage !== "dub");
  const file = ok.find((x) => x.stage === "cut") || ok[ok.length - 1] || null;
  const said = file || !(p.settings && p.settings.dub && p.settings.dub.to) ? p.language : p.settings.dub.to;
  const to = said === "en" ? "fa" : "en";
  const q = new URLSearchParams({ tab: "dub", to, title: `${p.title || ""} · ${to === "en" ? "English" : "فارسی"}`, kind: p.kind || "reel" });
  if (file) {
    q.set("from", p.id);
    q.set("run", file.run_id);
  } else if (p.source_url) q.set("src", p.source_url);
  return "/editing/new?" + q.toString();
}

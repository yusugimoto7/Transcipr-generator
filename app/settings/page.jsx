"use client";

// Settings (Hamed, Oct 27 2026: "everything about settings under Settings"), one page reached from
// the account menu, in tabs: General, Connections, Publishing, Tools, Team.
import { useEffect, useState } from "react";
import { Bell, Check, Copy, Download, Languages, Mic, MonitorDown, Settings, Share2 } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { IG_ACCOUNTS, IG_ACCOUNT_NOTES } from "../../lib/calendar/igAccounts";
import { s, Shell, LANG_CHOICES } from "../editing/ui";
import PasswordForm from "../editing/PasswordForm";
import PushSwitch from "../PushSwitch";
import ActivityLog from "./ActivityLog";
import { L, chooseLang, getLang, uiDir } from "../../lib/i18n";
import LegalLinks from "../LegalLinks";

// Tabs (Hamed, Dec 27 2026: the calendar's Channels window moved here, connections on their own,
// each Instagram page with its own state, and «توضیحات اضافه» cut down). The tab is the page's hash,
// so a sign-in coming back lands on #connections.
const TABS = [
  ["general", ["عمومی", "General"]],
  ["connections", ["اتصال‌ها", "Connections"], true],
  ["publishing", ["انتشار", "Publishing"], true],
  ["tools", ["ابزارها", "Tools"]],
  ["team", ["تیم", "Team"], true],
];

const YtIcon = ({ h = 16 }) => <img src="/brand/youtube-icon.svg" alt="YouTube" height={h} width={Math.round(h * 1.4285)} style={{ display: "block" }} />;

function SettingsPage({ user }) {
  const admin = !!(user && user.role === "admin");
  const tabs = TABS.filter((t) => !t[2] || admin);
  const [tab, setTab] = useState("general");
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      if (tabs.some((t) => t[0] === h)) setTab(h);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [admin]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (k) => {
    setTab(k);
    history.replaceState(null, "", "#" + k);
  };
  return (
    <div dir={uiDir()} style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 720, width: "100%", margin: "0 auto" }}>
      <h1 className={s.title}>
        <Settings size={22} aria-hidden style={{ verticalAlign: "-4px" }} /> {L("تنظیمات", "Settings")}
      </h1>
      <div role="tablist" className="no-scrollbar" style={{ display: "flex", gap: 2, overflowX: "auto", borderBottom: "1px solid var(--line)" }}>
        {tabs.map(([k, name]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => go(k)}
            style={{ font: "inherit", fontSize: 14, fontWeight: 600, padding: "9px 12px", background: "none", border: 0, cursor: "pointer", whiteSpace: "nowrap", color: tab === k ? "var(--primary, #32515d)" : "var(--text-2)", borderBottom: `2px solid ${tab === k ? "var(--primary, #32515d)" : "transparent"}`, marginBottom: -1 }}
          >
            {L(...name)}
          </button>
        ))}
      </div>
      {tab === "general" && (
        <>
          <section className={s.card}>
            <h2 className={s.h2}>
              <Languages size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("زبان برنامه", "App language")}
            </h2>
            <div role="radiogroup" aria-label={L("زبان برنامه", "App language")} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {LANG_CHOICES.map(([k, name]) => (
                <Button key={k} size="sm" variant={getLang() === k ? "default" : "outline"} role="radio" aria-checked={getLang() === k} onClick={() => getLang() !== k && chooseLang(k)} lang={k}>
                  {getLang() === k && <Check aria-hidden />} {name}
                </Button>
              ))}
            </div>
          </section>
          <section className={s.card}>
            <h2 className={s.h2}>
              <Bell size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("اعلان روی این دستگاه", "Notifications on this device")}
            </h2>
            <div>
              <PushSwitch itemClass={s.menuItem} labelClass={s.menuLabel} mutedClass={s.muted} />
            </div>
          </section>
          <PasswordForm user={user} inSettings />
        </>
      )}
      {tab === "connections" && admin && <Connections />}
      {tab === "publishing" && admin && <Publishing />}
      {tab === "tools" && (
        <>
          <ShareShortcut />
          <TrayApp />
          <VoiceExtension />
        </>
      )}
      {tab === "team" && admin && <ActivityLog />}
    </div>
  );
}

const NET = {
  instagram: ["IG", "linear-gradient(45deg,#f09433,#dc2743,#bc1888)"],
  tiktok: ["TT", "#111"],
  youtube: [null, "#fff"], // YouTube's own icon, drawn as given (YtIcon)
  x: ["X", "#000"],
  linkedin: ["in", "#0a66c2"],
};
const NET_NAMES = { tiktok: "TikTok", youtube: "YouTube", x: "X", linkedin: "LinkedIn" };

function useChannels() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const load = () => {
    setErr("");
    fetch("/api/calendar/channels", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || r.status);
        setD(j);
      })
      .catch((e) => setErr(String(e.message || e)));
  };
  useEffect(load, []);
  return [d, err, load];
}

function NetRow({ net, name, sub, state, children }) {
  const [abbr, bg] = NET[net];
  const badge = { ok: ["published", L("وصل", "Connected")], bad: ["failed", L("قطع", "Cut off")], off: ["draft", L("وصل نیست", "Not connected")] }[state];
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 0", borderTop: "1px solid var(--line)" }}>
      {net === "youtube" ? (
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 10, background: "#fff", border: "1px solid var(--line)", display: "grid", placeItems: "center", flexShrink: 0 }}><YtIcon h={18} /></span>
      ) : (
        <span aria-hidden style={{ width: 36, height: 36, borderRadius: 10, background: bg, color: "#fff", fontWeight: 800, fontSize: 13, display: "grid", placeItems: "center", flexShrink: 0 }}>{abbr}</span>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
          <b dir="ltr" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", unicodeBidi: "isolate" }}>{name}</b>
          <Badge variant={badge[0]}>{badge[1]}</Badge>
        </div>
        {sub && <div className={s.muted} style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{sub}</div>}
        {children && <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>{children}</div>}
      </div>
    </div>
  );
}

const day = (t) => (t ? new Date(t).toLocaleDateString(getLang() === "fa" ? "fa-IR" : "en-CA", { month: "short", day: "numeric" }) : "");

function Connections() {
  const [d, err, load] = useChannels();
  const [msg, setMsg] = useState("");
  const [paste, setPaste] = useState(false);
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("connected");
    if (m) {
      setMsg(m);
      history.replaceState(null, "", window.location.pathname + "#connections");
    }
  }, []);
  if (err) return <section className={s.card}><span style={{ color: "#b42318" }}>{err}</span><Button size="sm" variant="outline" onClick={load}>{L("دوباره", "Try again")}</Button></section>;
  if (!d) return <section className={s.card}><span className={s.muted}>{L("در حال خواندن وضعیت از هر شبکه…", "Reading each network's state…")}</span></section>;
  const ig = d.channels.instagram || {};
  const pages = ig.pages || [];
  return (
    <>
      {msg && <div className={s.card} style={{ background: "var(--primary-soft, #eef3f4)" }}>{msg}</div>}
      <section className={s.card} style={{ gap: 4 }}>
        <h2 className={s.h2}>{L("اینستاگرام", "Instagram")}</h2>
        <span className={s.muted} style={{ fontSize: 13 }}>{L("هر پیج جدا وصل می‌شه؛ با خود همون پیج وارد شو.", "Each page connects on its own; sign in as that page.")}</span>
        {pages.map((p) => {
          const state = p.state === "ok" ? "ok" : p.state === "missing" ? "off" : "bad";
          const sub = [
            L(...IG_ACCOUNT_NOTES[p.market]),
            p.state === "ok" && (p.source === "app" ? L(`وصل از ${day(p.since)}`, `connected ${day(p.since)}`) : L("از تنظیمات Render", "from Render's settings")),
            p.state === "wrong" && L(`این توکن پیج @${p.username} رو باز می‌کنه`, `this token opens @${p.username}`),
            p.state === "refused" && L("اینستاگرام اتصال رو قطع کرده؛ دوباره وارد شو", "Instagram cut the connection; sign in again"),
          ].filter(Boolean).join(" · ");
          return (
            <NetRow key={p.market} net="instagram" name={p.handle} sub={sub} state={state}>
              {ig.login ? (
                <Button asChild size="sm" variant={state === "ok" ? "outline" : "default"}>
                  <a href={`/api/calendar/connect/instagram?page=${p.market}`}>{state === "ok" ? L("اتصال دوباره", "Reconnect") : L("ورود با اینستاگرام", "Sign in with Instagram")}</a>
                </Button>
              ) : null}
            </NetRow>
          );
        })}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          <Button size="sm" variant="link" onClick={() => setPaste(!paste)}>{L("گذاشتن توکن دستی", "Paste a token by hand")}</Button>
          {ig.login_redirect && (
            <details className={s.muted} style={{ fontSize: 12.5 }}>
              <summary style={{ cursor: "pointer" }}>{L("نشانی بازگشت برای داشبورد متا", "Return address for Meta's dashboard")}</summary>
              <code dir="ltr" style={{ userSelect: "all", wordBreak: "break-all" }}>{ig.login_redirect}</code>
            </details>
          )}
        </div>
        {!ig.login && <span className={s.muted} style={{ fontSize: 12.5 }}>{L("برای «ورود با اینستاگرام» IG_APP_ID و IG_APP_SECRET باید روی Render باشن.", "«Sign in with Instagram» needs IG_APP_ID and IG_APP_SECRET on Render.")}</span>}
        {paste && <TokenPaste onSaved={load} />}
      </section>
      <YouTubeCard c={d.channels.youtube || {}} onChanged={load} />
      <section className={s.card} style={{ gap: 4 }}>
        <h2 className={s.h2}>{L("شبکه‌های دیگه", "Other networks")}</h2>
        {["tiktok", "x", "linkedin"].map((k) => {
          const c = d.channels[k] || {};
          return (
            <NetRow key={k} net={k} name={NET_NAMES[k]} sub={c.connected ? c.detail : c.connect ? L("هنوز وصل نشده", "not connected yet") : L("کلیدها روی Render نیست", "no keys on Render")} state={c.connected ? "ok" : "off"}>
              {c.connect && (
                <Button asChild size="sm" variant={c.connected ? "outline" : "default"}>
                  <a href={`/api/calendar/connect/${k}`}>{c.connected ? L("اتصال دوباره", "Reconnect") : L("اتصال", "Connect")}</a>
                </Button>
              )}
              {c.connect && c.redirect && !c.connected && (
                <details className={s.muted} style={{ fontSize: 12.5, width: "100%" }}>
                  <summary style={{ cursor: "pointer" }}>{L("نشانی بازگشت", "Return address")}</summary>
                  <code dir="ltr" style={{ userSelect: "all", wordBreak: "break-all" }}>{c.redirect}</code>
                </details>
              )}
            </NetRow>
          );
        })}
      </section>
    </>
  );
}

// YouTube (Hamed, Dec 27 2026: «روی اتصال یوتیوب به کانتنت کلندر کار کن»): one channel, signed in
// with Google. The state is Google's own answer (channels/youtube.js), and the one-time setup in
// Google Cloud is written out here, because only Hamed can do it in his Google account.
const Path = ({ children }) => <bdi dir="ltr" style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--ink, #1f2a30)", marginTop: 2 }}>{children}</bdi>;

function YouTubeCard({ c, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const disconnect = async () => {
    if (!window.confirm(L("اتصال یوتیوب قطع بشه؟ دسترسی برنامه در گوگل لغو می‌شه و توکن و اسم کانال از اینجا پاک می‌شه. پست‌های یوتیوب تا اتصال دوباره منتشر نمی‌شن.", "Disconnect YouTube? The app's access is revoked at Google and the token and channel name are deleted here. YouTube posts will not go out until it is connected again."))) return;
    setBusy(true);
    setNote("");
    try {
      const r = await fetch("/api/calendar/connect/youtube", { method: "DELETE" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || String(r.status));
      setNote(d.revoked ? L("قطع شد: دسترسی در گوگل لغو و اطلاعات کانال پاک شد.", "Disconnected: access revoked at Google and the channel's data deleted.") : L(`اطلاعات کانال پاک شد، ولی لغو در گوگل تأیید نشد (${d.note || "?"}). از myaccount.google.com/permissions هم برش دار.`, `The channel's data was deleted, but Google did not confirm the revoke (${d.note || "?"}). Remove it at myaccount.google.com/permissions too.`));
      onChanged && onChanged();
    } catch (e) {
      setNote(String(e.message || e));
    }
    setBusy(false);
  };
  const st = c.state || (c.keys === false ? "nokeys" : "missing");
  const state = c.connected ? "ok" : st === "refused" || st === "nochannel" ? "bad" : "off";
  const sub = [
    c.connected && c.handle && "\u2066" + c.handle + "\u2069",
    c.connected && c.since && L(`وصل از ${day(c.since)}`, `connected ${day(c.since)}`),
    st === "nokeys" && L("اول باید یک بار در Google Cloud راه‌اندازی بشه (پایین).", "Set it up once in Google Cloud first (below)."),
    st === "missing" && L("هنوز وصل نشده", "not connected yet"),
    st === "refused" && L("گوگل اتصال رو تموم کرده؛ دوباره وصل کن", "Google ended the connection; connect again"),
    st === "nochannel" && L("این حساب گوگل کانال یوتیوب نداره", "this Google account has no YouTube channel"),
    st === "error" && c.error && L(`آخرین بررسی جواب نداد: ${c.error}`, `last check failed: ${c.error}`),
  ].filter(Boolean).join(" · ");
  return (
    <section className={s.card} style={{ gap: 4 }}>
      <h2 className={s.h2}>YouTube</h2>
      <NetRow net="youtube" name={c.connected ? c.channel : "YouTube"} sub={sub} state={state}>
        {c.keys !== false && (
          <Button asChild size="sm" variant={c.connected ? "outline" : "default"}>
            <a href="/api/calendar/connect/youtube">{c.connected ? L("اتصال دوباره", "Reconnect") : L("ورود با گوگل", "Sign in with Google")}</a>
          </Button>
        )}
        {c.keys !== false && st !== "missing" && (
          <Button size="sm" variant="outline" disabled={busy} onClick={disconnect}>{busy ? L("در حال قطع…", "Disconnecting…") : L("قطع اتصال", "Disconnect")}</Button>
        )}
        {c.keys !== false && (
          <span className={s.muted} style={{ fontSize: 12, width: "100%" }}>
            {L("با ورود با گوگل، شرایط زیر رو می‌پذیری: ", "By signing in with Google you agree to: ")}
            <LegalLinks />
          </span>
        )}
      </NetRow>
      {note && <span style={{ fontSize: 12.5 }}>{note}</span>}
      <span className={s.muted} style={{ fontSize: 12.5 }}>
        {L("ویدیوی عمودی زیر ۳ دقیقه Short می‌شه. تا گوگل برنامه رو بررسی نکرده، ویدیوها خصوصی آپلود می‌شن و باید در YouTube Studio عمومی‌شون کنی.", "A vertical video under 3 minutes becomes a Short. Until Google has reviewed the app, uploads are private; make them public in YouTube Studio.")}
      </span>
      <details className={s.muted} style={{ fontSize: 12.5 }} open={st === "nokeys"}>
        <summary style={{ cursor: "pointer" }}>{L("راه‌اندازی در Google Cloud (یک بار)", "Setup in Google Cloud (once)")}</summary>
        <ol style={{ margin: "6px 0", paddingInlineStart: 20, display: "grid", gap: 6 }}>
          <li>{L("در console.cloud.google.com یک پروژه انتخاب کن (پروژهٔ n8n هم می‌شه)، بعد:", "At console.cloud.google.com pick a project (the n8n one will do), then:")}<Path>APIs & Services → Library → YouTube Data API v3 → Enable</Path></li>
          <li>{L("صفحهٔ رضایت: نوع External، اسم برنامه و ایمیل، بعد Publish app تا «In production» بشه. در حالت Testing گوگل هر ۷ روز اتصال رو قطع می‌کنه.", "Consent screen: External, app name and email, then Publish app so it is «In production». In Testing, Google ends the sign-in every 7 days.")}<Path>Google Auth Platform → Audience → Publish app</Path></li>
          <li>{L("یک Client از نوع Web application بساز و این نشانی رو در Authorized redirect URIs بذار:", "Create a Web application client and add this address under Authorized redirect URIs:")}<Path>Google Auth Platform → Clients → Create client → Web application</Path>
            {c.redirect && <code dir="ltr" style={{ display: "block", userSelect: "all", wordBreak: "break-all", marginTop: 4, padding: "4px 6px", background: "var(--surface-2, #f3f5f6)", borderRadius: 6 }}>{c.redirect}</code>}
          </li>
          <li>{L("Client ID و Client secret رو در Render بذار (توی چت نفرست):", "Put the Client ID and Client secret on Render (never in a chat):")}<Path>YOUTUBE_CLIENT_ID · YOUTUBE_CLIENT_SECRET</Path></li>
          <li>{L("بعد از راه‌اندازی دوبارهٔ سرور، همین‌جا «ورود با گوگل» رو بزن و حساب صاحب کانال (یا brand account کانال) رو انتخاب کن. اگه گوگل گفت برنامه تأیید نشده:", "Once the server has restarted, press «Sign in with Google» here and choose the account that owns the channel (or the channel's brand account). If Google says the app is unverified:")}<Path>Advanced → Go to … (unsafe) → Continue</Path></li>
        </ol>
      </details>
    </section>
  );
}

// A token pasted by hand for one page, when the sign-in cannot be used. The server checks it opens
// that very page before keeping it (/api/calendar/instagram-token).
function TokenPaste({ onSaved }) {
  const [page, setPage] = useState("alt");
  const [token, setToken] = useState("");
  const [st, setSt] = useState(null);
  const save = async () => {
    setSt({ busy: true });
    try {
      const r = await fetch("/api/calendar/instagram-token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page, token }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.status);
      setSt({ ok: L(`وصل شد: @${j.username}`, `Connected: @${j.username}`) });
      setToken("");
      onSaved();
    } catch (e) {
      setSt({ error: String(e.message || e) });
    }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
      <select value={page} onChange={(e) => setPage(e.target.value)} style={{ font: "inherit", padding: 8, borderRadius: 8, border: "1px solid var(--line)" }}>
        {Object.entries(IG_ACCOUNTS).map(([k, h]) => <option key={k} value={k}>{h}</option>)}
      </select>
      <textarea data-no-voice rows={3} dir="ltr" value={token} onChange={(e) => setToken(e.target.value)} placeholder={L("توکن دسترسی", "Access token")} style={{ fontFamily: "monospace", fontSize: 12, padding: 8, borderRadius: 8, border: "1px solid var(--line)" }} />
      <div>
        <Button size="sm" disabled={!token.trim() || (st && st.busy)} onClick={save}>{st && st.busy ? L("در حال بررسی…", "Checking…") : L("بررسی و ذخیره", "Check and save")}</Button>
      </div>
      {st && st.ok && <span style={{ color: "#15803d" }}>{st.ok}</span>}
      {st && st.error && <span style={{ color: "#b42318" }}>{st.error}</span>}
    </div>
  );
}

function Publishing() {
  const [d, err] = useChannels();
  if (err) return <section className={s.card}><span style={{ color: "#b42318" }}>{err}</span></section>;
  if (!d) return <section className={s.card}><span className={s.muted}>…</span></section>;
  const st = d.settings;
  const row = (name, on, note) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "8px 0", borderTop: "1px solid var(--line)" }}>
      <span>{name}{note && <span className={s.muted} style={{ display: "block", fontSize: 12.5 }}>{note}</span>}</span>
      <Badge variant={on ? "published" : "draft"}>{on ? L("روشن", "On") : L("خاموش", "Off")}</Badge>
    </div>
  );
  return (
    <section className={s.card} style={{ gap: 4 }}>
      <h2 className={s.h2}>{L("نحوهٔ انتشار", "How posts go out")}</h2>
      <span className={s.muted} style={{ fontSize: 13 }}>{L("فقط نمایش؛ با تنظیمات Render عوض می‌شه.", "Shown only; changed in Render's settings.")}</span>
      {row(L("پست در شبکه‌ها", "Posting to the networks"), st.platform_posting)}
      {row(L("انتشار خودکار سر ساعت", "Publishing at the set time"), st.autopublish, !st.autopublish && L("فقط با «انتشار همین الان»", "only with «Publish now»"))}
      {row(L("حالت آزمایشی", "Test mode"), st.dry_run)}
      <span className={s.muted} style={{ fontSize: 12.5, marginTop: 6 }}>
        {L("بدون تأیید تو منتشر می‌کنن: هر کس تیک «انتشار پست بدون تأیید» در صفحهٔ تیم رو داره، و هر کس هم تقویم محتوا و هم تاپیک انجین داره.", "Publish without your approval: anyone ticked «Publish without approval» on the Team page, and anyone with both Content calendar and Topic Engine access.")}
      </span>
    </section>
  );
}

// Each tool shows one line and opens its setup steps on a tap.
function Tool({ icon: Icon, title, line, children }) {
  return (
    <section className={s.card} style={{ gap: 6 }}>
      <h2 className={s.h2}>
        <Icon size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {title}
      </h2>
      <span className={s.muted} style={{ fontSize: 13 }}>{line}</span>
      <details>
        <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13.5 }}>{L("راه‌اندازی", "Set up")}</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>{children}</div>
      </details>
    </section>
  );
}

function KeyBox({ value, label }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <input readOnly value={value || "…"} data-no-voice data-no-copy dir="ltr" onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0, fontFamily: "monospace", fontSize: 12, padding: 8, border: "1px solid var(--line, #d0d5dd)", borderRadius: 8 }} aria-label={label} />
      <Button size="sm" variant="outline" onClick={copy} disabled={!value}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? L("کپی شد", "Copied") : L("کپی", "Copy")}
      </Button>
    </div>
  );
}

function usePersonalKey() {
  const [key, setKey] = useState("");
  useEffect(() => {
    fetch("/api/voice/key", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setKey(d.key || "")).catch(() => {});
  }, []);
  return key;
}

const Steps = ({ list }) => (
  <ol className={s.muted} style={{ margin: 0, paddingInlineStart: 20, lineHeight: 1.8, fontSize: 13.5 }}>
    {list.map((x, i) => <li key={i}>{L(x[0], x[1])}</li>)}
  </ol>
);
const KEY_NOTE = ["کلید شخصی خودته؛ به کسی نده. با عوض کردن رمز باطل می‌شه.", "Your personal key; do not share it. A new password ends it."];

// Notifications on a Windows computer (Hamed, Dec 3 2026): an icon next to the clock (public/tray)
// that asks /api/alerts/feed with this person's key.
function TrayApp() {
  const key = usePersonalKey();
  const url = key && typeof window !== "undefined" ? `${window.location.origin}/api/alerts/feed?k=${encodeURIComponent(key)}` : "";
  return (
    <Tool icon={MonitorDown} title={L("اعلان روی ویندوز", "Notifications on Windows")} line={L("آیکونی کنار ساعت ویندوز که اعلان‌ها و خبرهای فوری رو نشون می‌ده.", "An icon next to the Windows clock that shows your notifications and urgent news.")}>
      <Steps list={[
        ["فایل رو دانلود کن، Extract All بزن و پوشه رو در Documents بذار.", "Download the file, Extract All, and keep the folder in Documents."],
        ["Start.cmd رو اجرا کن (اگه ویندوز هشدار داد: More info ← Run anyway).", "Run Start.cmd (if Windows warns: More info → Run anyway)."],
        ["آدرس زیر رو در پنجره‌ای که باز می‌شه بذار.", "Paste the address below in the window that opens."],
        ["راست‌کلیک روی آیکون ← Start with Windows.", "Right-click the icon → Start with Windows."],
      ]} />
      <div><Button asChild size="sm" variant="outline"><a href="/sugimoto-alerts-windows.zip" download><Download aria-hidden /> {L("دانلود برنامهٔ ویندوز", "Download the Windows app")}</a></Button></div>
      <KeyBox value={url} label={L("آدرس شخصی", "Personal address")} />
      <span className={s.muted} style={{ fontSize: 12.5 }}>{L(...KEY_NOTE)}</span>
    </Tool>
  );
}

// Share a post from Instagram, TikTok or YouTube straight into Studio (Hamed, 5 Nov 2026): an iPhone
// Shortcut in the Share menu posts the link to /api/share with this person's key.
function ShareShortcut() {
  const key = usePersonalKey();
  const url = key && typeof window !== "undefined" ? `${window.location.origin}/api/share?k=${encodeURIComponent(key)}` : "";
  return (
    <Tool icon={Share2} title={L("فرستادن پست از Share گوشی", "Send posts from the phone's Share")} line={L("هر پستی که در اینستاگرام، تیک‌تاک، یوتیوب یا X می‌بینی با Share موضوع می‌شه.", "Any post on Instagram, TikTok, YouTube or X becomes a topic with Share.")}>
      <Steps list={[
        ["در Shortcuts یک میان‌بر تازه با اسم Topic Engine بساز.", "In Shortcuts make a new shortcut named Topic Engine."],
        ["Get Contents of URL: آدرس زیر، Method = POST، Body = Form، فیلد text = Shortcut Input.", "Get Contents of URL: the address below, Method POST, Body Form, field text = Shortcut Input."],
        ["Show Notification رو اضافه کن.", "Add Show Notification."],
        ["ⓘ ← Show in Share Sheet رو روشن کن.", "ⓘ → turn on Show in Share Sheet."],
      ]} />
      <KeyBox value={url} label={L("آدرس میان‌بر", "Shortcut address")} />
      <span className={s.muted} style={{ fontSize: 13 }}>{L("میان‌بر دوم با اسم Twin video و این آدرس: پست با لحن تو اسکریپت می‌شه و صفحهٔ ویدیوی انگلیسی باز می‌شه.", "A second shortcut named Twin video with this address: the post is written as your script and the English video sheet opens.")}</span>
      <KeyBox value={url ? url + "&video=1" : ""} label={L("آدرس میان‌بر ویدیو", "Twin video Shortcut address")} />
      <span className={s.muted} style={{ fontSize: 12.5 }}>{L(...KEY_NOTE)}</span>
    </Tool>
  );
}

// Voice typing outside the app (Hamed, Oct 29 2026: a microphone in Odoo's "Log note"): a browser
// extension (extensions/voice) that needs this person's key.
function VoiceExtension() {
  const key = usePersonalKey();
  return (
    <Tool icon={Mic} title={L("تایپ صوتی در سایت‌های دیگه", "Voice typing on other sites")} line={L("میکروفون روی هر کادر متن در Chrome یا Edge، مثل Log note در Odoo.", "A microphone on any text box in Chrome or Edge, like Odoo's Log note.")}>
      <Steps list={[
        ["افزونه رو دانلود کن و از حالت فشرده دربیار.", "Download the extension and unzip it."],
        ["chrome://extensions ← Developer mode ← Load unpacked ← پوشهٔ sugimoto-voice.", "chrome://extensions → Developer mode → Load unpacked → the sugimoto-voice folder."],
        ["روی آیکون افزونه کلید زیر رو بذار و ذخیره کن.", "Paste the key below in the extension's icon and save."],
      ]} />
      <div><Button asChild size="sm" variant="outline"><a href="/sugimoto-voice-extension.zip" download><Download aria-hidden /> {L("دانلود افزونه", "Download the extension")}</a></Button></div>
      <KeyBox value={key} label={L("کلید شخصی", "Personal key")} />
      <span className={s.muted} style={{ fontSize: 12.5 }}>{L(...KEY_NOTE)}</span>
    </Tool>
  );
}

export default function Page() {
  return <Shell>{(user) => <SettingsPage user={user} />}</Shell>;
}

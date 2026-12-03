"use client";

// Settings (Hamed, Oct 27 2026: "everything about settings under Settings"): the app's language,
// notifications on this device and the password, one page reached from the account menu, so the
// menu itself keeps only the apps and Sign out.
import { useEffect, useState } from "react";
import { Bell, Check, Copy, Download, Languages, Mic, MonitorDown, Settings, Share2 } from "lucide-react";
import { s, Shell, LANG_CHOICES } from "../editing/ui";
import PasswordForm from "../editing/PasswordForm";
import PushSwitch from "../PushSwitch";
import ActivityLog from "./ActivityLog";
import { L, chooseLang, getLang, uiDir } from "../../lib/i18n";

function SettingsPage({ user }) {
  return (
    <div dir={uiDir()} style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 560, width: "100%", margin: "0 auto" }}>
      <h1 className={s.title}>
        <Settings size={22} aria-hidden style={{ verticalAlign: "-4px" }} /> {L("تنظیمات", "Settings")}
      </h1>
      <section className={s.card}>
        <h2 className={s.h2}>
          <Languages size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("زبان برنامه", "App language")}
        </h2>
        <div role="radiogroup" aria-label={L("زبان برنامه", "App language")}>
          {LANG_CHOICES.map(([k, name]) => (
            <button key={k} className={s.menuItem} role="radio" aria-checked={getLang() === k} onClick={() => getLang() !== k && chooseLang(k)} lang={k}>
              {getLang() === k ? <Check size={16} aria-hidden /> : <span style={{ width: 16, display: "inline-block" }} />} {name}
            </button>
          ))}
        </div>
      </section>
      <section className={s.card}>
        <h2 className={s.h2}>
          <Bell size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("اعلان‌ها", "Notifications")}
        </h2>
        <div>
          <PushSwitch itemClass={s.menuItem} labelClass={s.menuLabel} mutedClass={s.muted} />
        </div>
      </section>
      <ShareShortcut />
      <TrayApp />
      <VoiceExtension />
      <PasswordForm user={user} inSettings />
      {user && user.role === "admin" && <ActivityLog />}
    </div>
  );
}

// Voice typing outside the app (Hamed, Oct 29 2026: a microphone in Odoo's "Log note"): a browser
// extension (extensions/voice) puts the same microphone on any site's text boxes; it needs this
// person's key, since it cannot carry the app's sign-in to another site.
// Share a post from Instagram, TikTok or YouTube straight into Studio (Hamed, 5 Nov 2026): an iPhone
// Shortcut in the Share menu posts the link to /api/share with this person's key. iPhone lets only
// installed apps into the Share menu, so a Shortcut is the way without Telegram.
// Notifications on a Windows computer (Hamed, Dec 3 2026): a small icon next to the clock that
// shows the same notifications as the phone, urgent news first of all. It is one script run by the
// PowerShell every Windows has (public/tray), and it asks /api/alerts/feed with this person's key.
function TrayApp() {
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    fetch("/api/voice/key", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setKey(d.key || "")).catch(() => {});
  }, []);
  const url = key && typeof window !== "undefined" ? `${window.location.origin}/api/alerts/feed?k=${encodeURIComponent(key)}` : "";
  const copy = () => navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
  const steps = [
    ["فایل زیر رو دانلود کن و از حالت فشرده دربیار (راست‌کلیک ← Extract All). پوشهٔ SugimotoAlerts رو جایی بذار که پاک نشه، مثلاً Documents.", "Download the file below and unpack it (right-click → Extract All). Keep the SugimotoAlerts folder somewhere it will stay, such as Documents."],
    ["روی Start.cmd دو بار کلیک کن. اگه ویندوز هشدار داد: More info ← Run anyway.", "Double-click Start.cmd. If Windows warns you: More info → Run anyway."],
    ["یک پنجره آدرس می‌خواد: آدرس شخصی پایین رو کپی کن و اونجا بذار.", "A window asks for an address: copy your personal address below and paste it there."],
    ["یک آیکون کنار ساعت میاد (شاید زیر فلش ^). راست‌کلیک ← «Start with Windows» رو بزن تا با روشن شدن کامپیوتر خودش بیاد؛ «Urgent news only» فقط خبرهای فوری رو نشون می‌ده.", "An icon appears next to the clock (perhaps under the ^ arrow). Right-click → Start with Windows so it comes back when the computer starts; Urgent news only shows just the urgent ones."],
  ];
  return (
    <section className={s.card}>
      <h2 className={s.h2}>
        <MonitorDown size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("اعلان روی ویندوز (کنار ساعت)", "Notifications on Windows (next to the clock)")}
      </h2>
      <p className={s.muted}>
        {L(
          "یک آیکون کوچک کنار ساعت ویندوز که هر دقیقه سر می‌زنه و خبرهای فوری و بقیهٔ اعلان‌هات رو گوشهٔ صفحه نشون می‌ده؛ با کلیک روی اعلان همون موضوع باز می‌شه. یک بار راه‌اندازی:",
          "A small icon next to the Windows clock that checks every minute and shows urgent news and your other notifications in the corner of the screen; a click on one opens that topic. One-time setup:"
        )}
      </p>
      <ol className={s.muted} style={{ margin: "4px 0 10px", paddingInlineStart: 20, lineHeight: 1.8 }}>
        {steps.map((x, i) => <li key={i}>{L(x[0], x[1])}</li>)}
      </ol>
      <a className={s.menuItem} style={{ width: "auto", display: "inline-flex", textDecoration: "none", marginBottom: 10 }} href="/sugimoto-alerts-windows.zip" download>
        <Download size={16} aria-hidden /> {L("دانلود برنامهٔ ویندوز", "Download the Windows app")}
      </a>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input readOnly value={url || "…"} data-no-voice data-no-copy dir="ltr" onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0, fontFamily: "monospace", fontSize: 12, padding: 8, border: "1px solid var(--line, #d0d5dd)", borderRadius: 8 }} aria-label={L("آدرس شخصی", "Personal address")} />
        <button className={s.menuItem} style={{ width: "auto" }} onClick={copy} disabled={!url}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? L("کپی شد", "Copied") : L("کپی", "Copy")}
        </button>
      </div>
      <p className={s.muted} style={{ marginTop: 6 }}>
        {L(
          "این آدرس کلید شخصی خودت رو داره؛ به کسی نده. راه بدون نصب هم هست: همین سایت رو در Chrome یا Edge ویندوز باز کن و بالاتر «اعلان روی این دستگاه» رو روشن کن.",
          "This address carries your personal key; do not share it. There is also a way with nothing to install: open this site in Chrome or Edge on Windows and turn on notifications on this device, above."
        )}
      </p>
    </section>
  );
}

function ShareShortcut() {
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [copied2, setCopied2] = useState(false);
  useEffect(() => {
    fetch("/api/voice/key", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setKey(d.key || "")).catch(() => {});
  }, []);
  const url = key && typeof window !== "undefined" ? `${window.location.origin}/api/share?k=${encodeURIComponent(key)}` : "";
  const copy = () => navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
  const steps = [
    ["برنامهٔ Shortcuts (میان‌برها) رو باز کن، + رو بزن و اسمش رو بذار Topic Engine.", "Open the Shortcuts app, tap + and name it Topic Engine."],
    ["کار «Get Contents of URL» (دریافت محتوای URL) رو اضافه کن و آدرس زیر رو در URL بذار.", "Add the action Get Contents of URL and paste the address below as its URL."],
    ["«Show More» رو بزن: Method رو POST کن، Request Body رو Form، یک فیلد با اسم text اضافه کن و مقدارش رو از نوار متغیرها «Shortcut Input» (ورودی میان‌بر) بذار.", "Tap Show More: set Method to POST, Request Body to Form, add a field named text and set its value to Shortcut Input (from the variables bar)."],
    ["کار «Show Notification» (نمایش اعلان) رو اضافه کن تا جواب سیستم رو ببینی.", "Add the action Show Notification, so you see the system's answer."],
    ["ⓘ پایین صفحه رو بزن و «Show in Share Sheet» رو روشن کن. ذخیره.", "Tap ⓘ at the bottom and turn on Show in Share Sheet. Save."],
    ["حالا در اینستاگرام، تیک‌تاک یا یوتیوب: Share ← «Share to… / More» ← Topic Engine. بار اول آیفون اجازهٔ وصل شدن می‌خواد: «Always Allow».", "Now in Instagram, TikTok or YouTube: Share → Share to… / More → Topic Engine. The first time, iPhone asks to connect: Always Allow."],
  ];
  return (
    <section className={s.card}>
      <h2 className={s.h2}>
        <Share2 size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("فرستادن پست از دکمهٔ Share گوشی", "Send posts from your phone's Share button")}
      </h2>
      <p className={s.muted}>
        {L(
          "هر ویدیو یا پستی که در اینستاگرام، تیک‌تاک، یوتیوب یا X می‌بینی رو با Share بفرست؛ سیستم متن ویدیو رو می‌خونه و یک موضوع در استودیو ← منابع خودم می‌سازه و وقتی آماده شد خبرت می‌کنه. یک بار راه‌اندازی، حدود دو دقیقه:",
          "Share any video or post you see on Instagram, TikTok, YouTube or X; the system reads what the video says, makes a topic in Studio → My sources and notifies you when it is ready. One-time setup, about two minutes:"
        )}
      </p>
      <ol className={s.muted} style={{ margin: "4px 0 10px", paddingInlineStart: 20, lineHeight: 1.8 }}>
        {steps.map((x, i) => <li key={i}>{L(x[0], x[1])}</li>)}
      </ol>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input readOnly value={url || "…"} data-no-voice data-no-copy dir="ltr" onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0, fontFamily: "monospace", fontSize: 12, padding: 8, border: "1px solid var(--line, #d0d5dd)", borderRadius: 8 }} aria-label={L("آدرس میان‌بر", "Shortcut address")} />
        <button className={s.menuItem} style={{ width: "auto" }} onClick={copy} disabled={!url}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? L("کپی شد", "Copied") : L("کپی", "Copy")}
        </button>
      </div>
      <p className={s.muted} style={{ marginTop: 6 }}>{L("این آدرس کلید شخصی خودت رو داره؛ به کسی نده. با عوض کردن رمز عبور باطل می‌شه و باید دوباره کپی‌اش کنی.", "This address carries your personal key; do not share it. Changing your password ends it, and you copy it again.")}</p>
      <h3 className={s.h2} style={{ fontSize: 15, marginTop: 16 }}>{L("میان‌بر دوم: ویدیوی دیجیتال‌توین", "Second Shortcut: twin video")}</h3>
      <p className={s.muted}>
        {L(
          "همون مراحل بالا رو با اسم «Twin video» تکرار کن و این آدرس رو بذار. پستی که با این میان‌بر بفرستی خونده می‌شه و با لحن خودت اسکریپت می‌شه. اعلانش صفحهٔ ویدیوی انگلیسی رو باز می‌کنه: متن رو تأیید یا ویرایش کن، ویدیوی نمونه رو انتخاب کن و «ساخت ویدیو» رو بزن؛ قبل از اون هیچ اعتبار هِی‌جنی خرج نمی‌شه. چیزی جایی منتشر نمی‌شه.",
          "Repeat the steps above with the name Twin video and this address. A post sent with it is read and written as your script. Its notification opens the English video sheet: check or edit the script, pick the sample video and tap Make video; no HeyGen credits are spent before that. Nothing is posted anywhere."
        )}
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input readOnly value={url ? url + "&video=1" : "…"} data-no-voice data-no-copy dir="ltr" onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 0, fontFamily: "monospace", fontSize: 12, padding: 8, border: "1px solid var(--line, #d0d5dd)", borderRadius: 8 }} aria-label={L("آدرس میان‌بر ویدیو", "Twin video Shortcut address")} />
        <button className={s.menuItem} style={{ width: "auto" }} onClick={() => navigator.clipboard.writeText(url + "&video=1").then(() => { setCopied2(true); setTimeout(() => setCopied2(false), 2000); }).catch(() => {})} disabled={!url}>
          {copied2 ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied2 ? L("کپی شد", "Copied") : L("کپی", "Copy")}
        </button>
      </div>
    </section>
  );
}

function VoiceExtension() {
  const [key, setKey] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    fetch("/api/voice/key", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setKey(d.key || "")).catch(() => {});
  }, []);
  const copy = () => navigator.clipboard.writeText(key).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
  return (
    <section className={s.card}>
      <h2 className={s.h2}>
        <Mic size={18} aria-hidden style={{ verticalAlign: "-3px" }} /> {L("تایپ صوتی در سایت‌های دیگر (مثل Odoo)", "Voice typing on other sites (like Odoo)")}
      </h2>
      <ol className={s.muted} style={{ margin: "4px 0 10px", paddingInlineStart: 20, lineHeight: 1.8 }}>
        <li>{L("فایل افزونه را بگیر و از حالت فشرده باز کن.", "Download the extension and unzip it.")}</li>
        <li>{L("در Chrome یا Edge آدرس chrome://extensions را باز کن، «Developer mode» را روشن کن، «Load unpacked» را بزن و پوشهٔ sugimoto-voice را انتخاب کن.", "In Chrome or Edge open chrome://extensions, turn on Developer mode, click Load unpacked and choose the sugimoto-voice folder.")}</li>
        <li>{L("روی آیکون افزونه بزن و کلید زیر را آنجا بگذار و ذخیره کن.", "Click the extension's icon, paste the key below and save.")}</li>
        <li>{L("در هر کادر متن (Log note در Odoo) میکروفون گوشهٔ کادر را بزن، فارسی یا انگلیسی حرف بزن، دوباره بزن.", "In any text box (Odoo's Log note) tap the microphone at its corner, speak Farsi or English, tap again.")}</li>
      </ol>
      <a className={s.menuItem} href="/sugimoto-voice-extension.zip" download style={{ textDecoration: "none" }}>
        <Download size={16} aria-hidden /> {L("دانلود افزونه", "Download the extension")}
      </a>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
        <input readOnly value={key || "…"} data-no-voice data-no-copy dir="ltr" onFocus={(e) => e.target.select()} style={{ flex: 1, fontFamily: "monospace", fontSize: 12, padding: 8, border: "1px solid var(--line, #d0d5dd)", borderRadius: 8 }} aria-label={L("کلید شخصی", "Personal key")} />
        <button className={s.menuItem} style={{ width: "auto" }} onClick={copy} disabled={!key}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? L("کپی شد", "Copied") : L("کپی", "Copy")}
        </button>
      </div>
      <p className={s.muted} style={{ marginTop: 6 }}>{L("این کلید فقط برای خودت است؛ با عوض کردن رمز عبور باطل می‌شود.", "This key is yours alone; changing your password ends it.")}</p>
    </section>
  );
}

export default function Page() {
  return <Shell>{(user) => <SettingsPage user={user} />}</Shell>;
}

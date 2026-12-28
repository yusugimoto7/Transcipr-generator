"use client";

// A post's TikTok settings, laid out as TikTok's content sharing guidelines ask (Dec 28 2026, for the
// Content Posting API review): the connected account read from TikTok each time this opens and named
// with its picture, who can see the post chosen from that account's own options with nothing chosen
// beforehand, Comment / Duet / Stitch off until switched on (and greyed out where the account has them
// off), the commercial content disclosure off until switched on, and TikTok's declaration above the
// publish buttons. Nothing here posts: the composer's own buttons do, after approval.

import { useEffect, useState } from "react";
import { apiAt } from "../editing/ui";
import { L, uiDir } from "../../lib/i18n";

const PRIVACY = {
  PUBLIC_TO_EVERYONE: ["همه", "Everyone"],
  MUTUAL_FOLLOW_FRIENDS: ["دوستان (دنبال‌کنندهٔ متقابل)", "Friends"],
  FOLLOWER_OF_CREATOR: ["دنبال‌کننده‌ها", "Followers"],
  SELF_ONLY: ["فقط خودم", "Only me"],
};
const MUSIC = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const BRANDED = "https://www.tiktok.com/legal/page/global/bc-policy/en";

export default function TikTokSettings({ value, onChange, disabled, c }) {
  const v = value || {};
  const [creator, setCreator] = useState(null);
  const [err, setErr] = useState(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let live = true;
    setErr(null);
    apiAt("/api/calendar", "/tiktok")
      .then((d) => live && setCreator(d.creator))
      .catch((e) => live && setErr(e.message || String(e)));
    return () => {
      live = false;
    };
  }, [n]);

  const set = (patch) => onChange(patch);
  const options = (creator && creator.privacy) || [];
  const branded = !!(v.commercial && v.brand_content);
  const organic = !!(v.commercial && v.brand_organic);
  const busy = err && /spam_risk|too_many|reached_active_user_cap|rate_limit/i.test(err);
  const box = { display: "grid", gap: 10, padding: "10px 0", fontSize: 13 };
  const tick = (key, label, off) => (
    <label className={c.row} style={{ opacity: off ? 0.45 : 1 }} title={off ? L("این حساب این رو در تیک‌تاک خاموش کرده", "Turned off for this account in TikTok") : ""}>
      <input type="checkbox" checked={!off && !!v[key]} disabled={disabled || off} onChange={(e) => set({ [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <div style={box} dir={uiDir()}>
      {!creator && !err && <div className={c.muted}>{L("در حال خواندن حساب تیک‌تاک…", "Reading the TikTok account…")}</div>}
      {err && (
        <div className={`${c.banner} ${c.bWarn}`}>
          {busy
            ? L("این حساب تیک‌تاک الان نمی‌تونه پست بذاره (سقف پست‌های تیک‌تاک). کمی بعد دوباره امتحان کن.", "This TikTok account cannot post right now (TikTok's posting limit). Please try again later.")
            : L("حساب تیک‌تاک خونده نشد: ", "Could not read the TikTok account: ") + err}{" "}
          <button type="button" className={c.btn} onClick={() => setN(n + 1)}>
            {L("دوباره", "Retry")}
          </button>
        </div>
      )}
      {creator && (
        <div className={c.row} style={{ gap: 10 }}>
          {creator.avatar && <img src={creator.avatar} alt="" width={32} height={32} style={{ borderRadius: "50%" }} referrerPolicy="no-referrer" />}
          <div>
            <div className={c.muted}>{L("انتشار در تیک‌تاک با حساب", "Posting to TikTok as")}</div>
            <strong>{creator.nickname}</strong>
            {creator.username && <span className={c.muted}> <bdi>@{creator.username}</bdi></span>}
          </div>
        </div>
      )}

      <label style={{ display: "grid", gap: 4 }}>
        <span className={c.label}>{L("چه کسی این پست رو ببینه", "Who can view this post")}</span>
        <select id="cmp-ttprivacy" className={c.select} value={v.privacy || ""} disabled={disabled || !creator} onChange={(e) => set({ privacy: e.target.value })}>
          <option value="" disabled>
            {L("انتخاب کن…", "Choose…")}
          </option>
          {options.map((o) => {
            const off = o === "SELF_ONLY" && branded;
            return (
              <option key={o} value={o} disabled={off} title={off ? L("محتوای اسپانسری نمی‌تونه خصوصی باشه", "Branded content visibility cannot be set to private") : ""}>
                {PRIVACY[o] ? L(...PRIVACY[o]) : o}
                {off ? L(" (برای محتوای اسپانسری نمی‌شه)", " (not for branded content)") : ""}
              </option>
            );
          })}
        </select>
        {creator && !v.privacy && <span className={c.muted}>{L("تا انتخاب نشه، پست تأیید و منتشر نمی‌شه.", "The post cannot be approved or published until this is chosen.")}</span>}
      </label>

      <div style={{ display: "grid", gap: 4 }}>
        <span className={c.label}>{L("اجازه به بیننده‌ها", "Allow users to")}</span>
        <div className={c.row} style={{ gap: 16, flexWrap: "wrap" }}>
          {tick("allow_comment", L("کامنت", "Comment"), creator && creator.comment_disabled)}
          {tick("allow_duet", L("دوئت", "Duet"), creator && creator.duet_disabled)}
          {tick("allow_stitch", L("استیچ", "Stitch"), creator && creator.stitch_disabled)}
        </div>
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <label className={c.row}>
          <input type="checkbox" checked={!!v.commercial} disabled={disabled} onChange={(e) => set({ commercial: e.target.checked, ...(e.target.checked ? {} : { brand_organic: false, brand_content: false }) })} />
          <span>
            <span className={c.label}>{L("اعلام محتوای تجاری", "Disclose video content")}</span>
            <br />
            <span className={c.muted}>{L("اگه این ویدیو خودت، یک کسب‌وکار یا یک برند دیگه رو تبلیغ می‌کنه روشنش کن.", "Turn on to disclose that this video promotes goods or services in exchange for something of value. Your video could promote yourself, a third party, or both.")}</span>
          </span>
        </label>
        {v.commercial && (
          <div style={{ display: "grid", gap: 6, paddingInlineStart: 24 }}>
            <label className={c.row}>
              <input type="checkbox" checked={organic} disabled={disabled} onChange={(e) => set({ brand_organic: e.target.checked })} />
              <span>
                {L("برند خودت", "Your brand")} <span className={c.muted}>{L("· خودت یا کسب‌وکار خودت رو تبلیغ می‌کنی", "· You are promoting yourself or your own business")}</span>
              </span>
            </label>
            <label className={c.row} style={{ opacity: v.privacy === "SELF_ONLY" ? 0.45 : 1 }} title={v.privacy === "SELF_ONLY" ? L("محتوای اسپانسری نمی‌تونه خصوصی باشه", "Branded content visibility cannot be set to private") : ""}>
              <input type="checkbox" checked={branded} disabled={disabled || v.privacy === "SELF_ONLY"} onChange={(e) => set({ brand_content: e.target.checked })} />
              <span>
                {L("محتوای اسپانسری", "Branded content")} <span className={c.muted}>{L("· یک برند یا کسب‌وکار دیگه رو تبلیغ می‌کنی", "· You are promoting another brand or a third party")}</span>
              </span>
            </label>
            <span className={c.muted}>
              {branded
                ? L("ویدیوت با برچسب «Paid partnership» نشون داده می‌شه.", "Your video will be labeled as 'Paid partnership'.")
                : organic
                  ? L("ویدیوت با برچسب «Promotional content» نشون داده می‌شه.", "Your video will be labeled as 'Promotional content'.")
                  : L("باید بگی ویدیو خودت رو تبلیغ می‌کنه، یه برند دیگه رو، یا هر دو.", "You need to indicate if your content promotes yourself, a third party, or both.")}
            </span>
          </div>
        )}
      </div>

      <div className={c.muted}>
        {branded ? (
          <>
            {L("با انتشار، ", "By posting, you agree to TikTok's ")}
            <a href={BRANDED} target="_blank" rel="noreferrer">{L("سیاست محتوای اسپانسری", "Branded Content Policy")}</a>
            {L(" و ", " and ")}
            <a href={MUSIC} target="_blank" rel="noreferrer">{L("تأیید استفاده از موسیقی", "Music Usage Confirmation")}</a>
            {L(" تیک‌تاک رو می‌پذیری.", ".")}
          </>
        ) : (
          <>
            {L("با انتشار، ", "By posting, you agree to TikTok's ")}
            <a href={MUSIC} target="_blank" rel="noreferrer">{L("تأیید استفاده از موسیقی", "Music Usage Confirmation")}</a>
            {L(" تیک‌تاک رو می‌پذیری.", ".")}
          </>
        )}
        <br />
        {creator && creator.max_seconds ? L(`بلندترین ویدیویی که این حساب می‌تونه بذاره: ${creator.max_seconds} ثانیه. `, `Longest video this account can post: ${creator.max_seconds} s. `) : ""}
        {L("بعد از انتشار، چند دقیقه طول می‌کشه تا تیک‌تاک ویدیو رو آماده کنه و توی پروفایل نشون بده.", "After publishing, it may take a few minutes for TikTok to process the video and show it on the profile.")}
      </div>
    </div>
  );
}

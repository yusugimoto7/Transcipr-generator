"use client";

// A post's YouTube settings as YouTube's API policies ask (Dec 29 2026, for the API compliance
// review): the channel the video goes to, a title that YouTube accepts (required, at most 100
// characters, no < or >), who sees it, whether it is made for kids (chosen by a person, nothing chosen
// beforehand), the tags taken from the caption's hashtags, and the Community Guidelines line above
// the publish buttons. The description is the caption, counted in bytes under the editor.

import { L, uiDir } from "../../lib/i18n";
import { titleProblem, tagsOf, YT_TITLE_MAX } from "../../lib/calendar/ytmeta";
import { COMMUNITY_GUIDELINES } from "../../lib/legal";

export const YtIcon = ({ h = 14 }) => <img src="/brand/youtube-icon.svg" alt="YouTube" height={h} width={Math.round(h * 1.4285)} style={{ display: "inline-block", verticalAlign: "middle" }} />;

export default function YouTubeSettings({ value, caption, status, onChange, disabled, c }) {
  const v = value || {};
  const st = status || {};
  const bad = titleProblem(v.title);
  const tags = tagsOf(caption);
  const box = { display: "grid", gap: 10, padding: "10px 0", fontSize: 13 };
  return (
    <div style={box} dir={uiDir()}>
      <div className={c.row} style={{ gap: 6 }}>
        <YtIcon h={16} />
        {st.connected ? (
          <span>
            {L("کانال: ", "Channel: ")}
            <b dir="auto">{st.channel || "YouTube"}</b>
            {st.handle ? <bdi dir="ltr" className={c.muted}> {st.handle}</bdi> : null}
          </span>
        ) : (
          <span className={c.muted}>{L("کانال یوتیوب وصل نیست؛ ادمین از تنظیمات → اتصال‌ها وصلش می‌کنه.", "No YouTube channel is connected; the admin connects it in Settings → Connections.")}</span>
        )}
      </div>

      <label style={{ display: "grid", gap: 4 }}>
        <span className={c.label}>{L("عنوان (لازم)", "Title (required)")}</span>
        <input id="cmp-yttitle" className={c.input} dir="auto" maxLength={YT_TITLE_MAX + 20} placeholder={L("عنوان ویدیو در یوتیوب", "The video's title on YouTube")} value={v.title || ""} disabled={disabled} onChange={(e) => onChange({ title: e.target.value })} />
        <span className={bad ? "" : c.muted} style={{ fontSize: 12, color: bad ? "#b42318" : undefined }}>
          {[...String(v.title || "").trim()].length}/{YT_TITLE_MAX}
          {bad ? " · " + L(...bad) : ""}
        </span>
      </label>

      <label className={c.row}>
        <span className={c.label}>{L("چه کسی ببینه", "Visibility")}</span>
        <select id="cmp-ytprivacy" className={c.select} value={v.privacy || "private"} disabled={disabled} onChange={(e) => onChange({ privacy: e.target.value })}>
          <option value="private">{L("خصوصی (فقط خودم)", "Private (only me)")}</option>
          <option value="unlisted">{L("فقط با لینک", "Unlisted (link only)")}</option>
          <option value="public">{L("عمومی", "Public")}</option>
        </select>
      </label>

      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 4 }}>
        <legend className={c.label}>{L("مخاطب: برای کودکان ساخته شده؟ (لازم)", "Audience: is it made for kids? (required)")}</legend>
        <label className={c.row}>
          <input type="radio" name="cmp-ytkids" checked={v.kids === "no"} disabled={disabled} onChange={() => onChange({ kids: "no" })} />
          {L("نه، برای کودکان ساخته نشده", "No, it's not made for kids")}
        </label>
        <label className={c.row}>
          <input type="radio" name="cmp-ytkids" checked={v.kids === "yes"} disabled={disabled} onChange={() => onChange({ kids: "yes" })} />
          {L("بله، برای کودکان ساخته شده", "Yes, it's made for kids")}
        </label>
        {!v.kids && <span style={{ fontSize: 12, color: "#b42318" }}>{L("قبل از تأیید یکی رو انتخاب کن. یوتیوب طبق قانون COPPA این رو از سازندهٔ ویدیو می‌خواد.", "Choose one before approval. YouTube asks the creator for this under COPPA.")}</span>}
      </fieldset>

      <div style={{ display: "grid", gap: 4 }}>
        <span className={c.label}>{L("تگ‌ها (از هشتگ‌های کپشن)", "Tags (from the caption's hashtags)")}</span>
        {tags.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {tags.map((t) => (
              <span key={t} dir="auto" style={{ fontSize: 12, padding: "2px 8px", borderRadius: 99, background: "var(--surface-2, #f1f3f4)", border: "1px solid var(--line)" }}>{t}</span>
            ))}
          </div>
        ) : (
          <span className={c.muted} style={{ fontSize: 12 }}>{L("کپشن هشتگی نداره، پس ویدیو بدون تگ می‌ره.", "The caption has no hashtags, so the video goes without tags.")}</span>
        )}
      </div>

      <div className={c.muted} style={{ fontSize: 12 }}>
        {L("با انتشار، تأیید می‌کنی که این محتوا با ", "By publishing you certify this content complies with the ")}
        <a href={COMMUNITY_GUIDELINES} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline", color: "inherit" }}>
          {L("رهنمودهای انجمن یوتیوب", "YouTube Community Guidelines")}
        </a>
        {L(" مطابقت داره.", ".")}
      </div>
    </div>
  );
}

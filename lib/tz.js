// The team works from two places, so a time is never shown as a bare clock reading. Every person
// sees times in their own device's time zone (so it follows where they are), named, and next to the
// same moment in the team's other places. The stored value is always the exact moment (ISO, UTC);
// only the text changes.

import { L, getLang } from "./i18n.js";

// `name` stays the English name for code that reads it; `fa` is what a Persian screen shows.
export const TEAM_ZONES = [
  { id: "America/Vancouver", name: "Vancouver", fa: "ونکوور" },
  { id: "Asia/Tehran", name: "Tehran", fa: "تهران" },
];

// Locale for day and month names in the chosen interface language. Persian keeps the Gregorian
// calendar so the names match the calendar grids, which are Gregorian.
export function dateLocale() {
  return getLang() === "fa" ? "fa-IR-u-ca-gregory" : "en-US";
}

export function myZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch (_) {
    return "UTC";
  }
}

// "Vancouver" for a team zone, otherwise the city part of the zone's name ("Europe/Berlin" → "Berlin").
export function zoneName(id) {
  const t = TEAM_ZONES.find((z) => z.id === id);
  return t ? L(t.fa, t.name) : String(id).split("/").pop().replace(/_/g, " ");
}

function parts(date, tz, opts) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts }).formatToParts(date);
}

// Minutes the zone is ahead of UTC at that moment.
export function offsetMin(date, tz) {
  const p = Object.fromEntries(parts(date, tz, { hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

// "PDT" / "GMT+3:30": the short name the browser gives, so summer time is never a surprise.
export function zoneAbbr(date, tz) {
  const p = parts(date, tz, { timeZoneName: "short" }).find((x) => x.type === "timeZoneName");
  return p ? p.value : "";
}

function clock(date, tz) {
  return new Intl.DateTimeFormat(dateLocale(), { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(date);
}
function day(date, tz) {
  return new Intl.DateTimeFormat(dateLocale(), { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(date);
}

// The zones to show for a moment: the viewer's own first, then each team zone that is not at the
// same offset as one already listed.
export function zonesFor(date) {
  const mine = myZone();
  const out = [{ id: mine, name: zoneName(mine), mine: true }];
  for (const z of TEAM_ZONES) {
    if (out.some((o) => offsetMin(date, o.id) === offsetMin(date, z.id))) continue;
    out.push({ ...z, name: zoneName(z.id), mine: false });
  }
  return out;
}

// "Mon, Oct 19 · 9:00 AM Vancouver (PDT) · 7:30 PM Tehran". Another place's day is added only when
// it is not the same calendar day as the viewer's.
export function whenAll(iso, { withZone = true } = {}) {
  if (!iso) return "";
  const date = new Date(iso);
  if (isNaN(date)) return "";
  const zs = zonesFor(date);
  const mineDay = day(date, zs[0].id);
  const bits = zs.map((z, i) => {
    const d = day(date, z.id);
    return `${clock(date, z.id)} ${z.name}${i === 0 && withZone ? ` (${zoneAbbr(date, z.id)})` : ""}${i > 0 && d !== mineDay ? ` (${d})` : ""}`;
  });
  return `${mineDay} · ${bits.join(" · ")}`;
}

// A datetime-local value ("2026-10-19T09:00") read in the viewer's own zone, as an ISO moment.
export function localToIso(v) {
  return v ? new Date(v).toISOString() : null;
}

// The same moment in every team zone, for the line under a time picker.
export function pickerNote(localValue) {
  if (!localValue) return "";
  const date = new Date(localValue);
  if (isNaN(date)) return "";
  const zone = `${zoneName(myZone())} (${zoneAbbr(date, myZone())})`;
  return `${L(`منطقهٔ زمانی شما: ${zone}.`, `Your time zone: ${zone}.`)} ${whenAll(date.toISOString(), { withZone: false })}`;
}

// ── Picking a time in a chosen place (Hamed, Dec 4 2026: «اینجا تایم زون رو نشون بده؛ دیفالت ساعت شهر
// ونکوور باشه»). The phone's own picker knows only the phone's zone and never names it, so the picker
// is given a place, Vancouver unless the person chose another, and the typed clock time is read there.

export const DEFAULT_PICK_ZONE = "America/Vancouver";

// "2026-12-04T19:30" as the clock reads in that zone at that moment.
export function isoToZoned(iso, tz) {
  if (!iso) return "";
  const date = new Date(iso);
  if (isNaN(date)) return "";
  const p = Object.fromEntries(parts(date, tz, { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// The moment a clock reading in that zone stands for, as ISO. Twice round, so a day when summer time
// begins or ends lands on the right hour.
export function zonedToIso(local, tz) {
  const m = String(local || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = asUtc - offsetMin(new Date(asUtc), tz) * 60000;
  t = asUtc - offsetMin(new Date(t), tz) * 60000;
  return new Date(t).toISOString();
}

// The places offered in a picker: the team's, then this device's own when it is somewhere else.
export function pickZones() {
  const out = TEAM_ZONES.map((z) => z.id);
  const mine = myZone();
  if (!out.includes(mine)) out.push(mine);
  return out;
}

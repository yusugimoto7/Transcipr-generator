"use client";

// A date and time picked in a named place (Hamed, Dec 4 2026: the phone's picker showed a clock with
// no zone, and the team works from Vancouver and Tehran). The place is chosen next to the picker,
// Vancouver unless this device chose another (kept on the device), and the line under it says the
// same moment in the team's other places. `value` and `onChange` are ISO moments, as stored.

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { L } from "../lib/i18n";
import { DEFAULT_PICK_ZONE, isoToZoned, zonedToIso, pickZones, zoneName, zoneAbbr, whenAll } from "../lib/tz";

const KEY = "pick-zone";

export default function ZonedTimeInput({ value, onChange, id, className = "", style = {}, inputStyle = {}, noteClassName = "", noteStyle = {} }) {
  const [tz, setTz] = useState(DEFAULT_PICK_ZONE);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved && pickZones().includes(saved)) setTz(saved);
    } catch (_) {}
  }, []);
  const choose = (z) => {
    setTz(z);
    try {
      localStorage.setItem(KEY, z);
    } catch (_) {}
  };
  const at = value ? new Date(value) : new Date();
  return (
    <div className={className} style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 0, ...style }}>
      <div style={{ display: "flex", gap: 6, alignItems: "stretch", flexWrap: "wrap" }}>
        <input
          id={id}
          type="datetime-local"
          data-no-voice
          value={isoToZoned(value, tz)}
          onChange={(e) => onChange(e.target.value ? zonedToIso(e.target.value, tz) : null)}
          style={{ font: "inherit", fontSize: 14, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--line, #d0d5dd)", background: "var(--surface, #fff)", color: "inherit", flex: 1, minWidth: 180, ...inputStyle }}
        />
        <select
          value={tz}
          onChange={(e) => choose(e.target.value)}
          aria-label={L("منطقهٔ زمانی", "Time zone")}
          style={{ font: "inherit", fontSize: 13.5, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--line, #d0d5dd)", background: "var(--surface, #fff)", color: "inherit" }}
        >
          {pickZones().map((z) => (
            <option key={z} value={z}>
              {zoneName(z)} ({zoneAbbr(at, z)})
            </option>
          ))}
        </select>
      </div>
      <span className={noteClassName} style={{ fontSize: 12, lineHeight: 1.5, opacity: 0.85, ...noteStyle }}>
        <Clock size={12} aria-hidden style={{ verticalAlign: "-2px" }} />{" "}
        {value
          ? `${L(`ساعت بالا به وقت ${zoneName(tz)} (${zoneAbbr(at, tz)}) است.`, `The time above is ${zoneName(tz)} time (${zoneAbbr(at, tz)}).`)} ${whenAll(value, { withZone: false })}`
          : L(`ساعت به وقت ${zoneName(tz)} (${zoneAbbr(at, tz)}) وارد می‌شه.`, `The time is entered in ${zoneName(tz)} time (${zoneAbbr(at, tz)}).`)}
      </span>
    </div>
  );
}

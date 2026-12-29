"use client";

import LegalLinks from "./LegalLinks";

// On every screen (YouTube API compliance, Dec 29 2026). The hand editor fills the whole screen, so
// its footer sits under it and is reached by scrolling; on a phone's calendar it stays clear of the
// bottom tab bar (globals.css).
export default function LegalFooter() {
  return (
    <footer
      data-legal-footer
      style={{
        padding: "14px 12px calc(14px + env(safe-area-inset-bottom))",
        textAlign: "center",
        fontSize: 12,
        lineHeight: 1.8,
        color: "var(--text-2, #5b6b73)",
      }}
    >
      <LegalLinks />
    </footer>
  );
}

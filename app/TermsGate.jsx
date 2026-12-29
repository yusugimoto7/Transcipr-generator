"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import LegalLinks from "./LegalLinks";
import { hasAgreed } from "../lib/legal";
import { L, uiDir } from "../lib/i18n";

// Someone already signed in (a session lasts 90 days) who has not agreed to the Privacy Policy and
// the Terms yet is asked here, on whatever page they open, before going on (YouTube API compliance,
// Dec 29 2026). New sign-ins agree on the sign-in page itself.
export default function TermsGate() {
  const path = usePathname() || "";
  const [ask, setAsk] = useState(false);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const skip = /^\/(editing\/)?login\b/.test(path);
  useEffect(() => {
    if (skip) return;
    let live = true;
    fetch("/api/editing/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d && d.user && setAsk(!hasAgreed(d.user)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [skip]);
  if (!ask || skip) return null;
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/editing/auth/terms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agree: true }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || String(r.status));
      setAsk(false);
    } catch (e) {
      setError(String(e.message || e));
      setBusy(false);
    }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label={L("پذیرش شرایط", "Agree to the terms")} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(9,15,25,.6)", display: "grid", placeItems: "center", padding: 16 }}>
      <div dir={uiDir()} style={{ background: "#fff", color: "#1f2a30", borderRadius: 14, padding: 20, maxWidth: 440, width: "100%", display: "grid", gap: 12, fontSize: 14, lineHeight: 1.8 }}>
        <b style={{ fontSize: 16 }}>{L("قبل از ادامه", "Before you go on")}</b>
        <span>{L("برای استفاده از برنامه، سیاست حریم خصوصی و شرایط استفادهٔ Sugimoto Visa رو بخون و بپذیر. اتصال یوتیوب تابع شرایط خدمات یوتیوب و سیاست حریم خصوصی گوگل است.", "To use the app, read and agree to Sugimoto Visa's Privacy Policy and Terms. The YouTube connection is subject to the YouTube Terms of Service and the Google Privacy Policy.")}</span>
        <LegalLinks style={{ fontSize: 13 }} />
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input id="terms-agree" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 6 }} />
          <span>{L("سیاست حریم خصوصی و شرایط استفاده رو خوندم و می‌پذیرم.", "I have read and agree to the Privacy Policy and the Terms.")}</span>
        </label>
        {error && <span style={{ color: "#b42318" }}>{error}</span>}
        <button type="button" disabled={!agree || busy} onClick={send} style={{ font: "inherit", fontWeight: 700, padding: "10px 14px", borderRadius: 10, border: 0, background: agree ? "#32515d" : "#9aa8ae", color: "#fff", cursor: agree ? "pointer" : "default" }}>
          {busy ? L("در حال ثبت…", "Saving…") : L("می‌پذیرم و ادامه می‌دم", "Agree and continue")}
        </button>
      </div>
    </div>
  );
}

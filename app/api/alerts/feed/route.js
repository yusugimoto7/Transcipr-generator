import { userForVoiceKey } from "../../../../lib/voice/key";
import { inboxOf } from "../../../../lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What the Windows tray app asks every minute (public/tray, Hamed Dec 3 2026: «یه اپلیکیشن تو
// تری که روی دسکتاپ ویندوز نوتیفیکیشن بفرسته»): this person's notifications newer than `since`,
// in their own app language. Open in access.js; the personal key in the address is the check (the
// same key as the Share shortcut and the voice extension, ended by a new password). `urgent=1`
// keeps only the urgent desk's (tag "urgent-…"). Read-only: it marks nothing as seen.
export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const user = await userForVoiceKey(q.get("k") || "");
  if (!user) return Response.json({ error: "unknown key" }, { status: 401 });
  const since = Number(q.get("since")) || 0;
  const onlyUrgent = q.get("urgent") === "1";
  const i = user.lang === "en" ? 1 : 0;
  const pick = (v) => (Array.isArray(v) ? v[i] || v[0] : v) || "";
  const origin = (process.env.PUBLIC_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
  const { items } = await inboxOf(user.id);
  const out = (items || [])
    // the first call (since=0) only learns the time: a new install does not replay old notifications
    .filter((x) => since && x.at > since && (!onlyUrgent || /^urgent-/.test(x.tag || "")))
    .sort((a, b) => a.at - b.at)
    .slice(-10)
    .map((x) => ({ id: x.id, at: x.at, title: String(pick(x.title)).slice(0, 120), body: String(pick(x.body)).slice(0, 300), url: /^https?:/i.test(x.url || "") ? x.url : origin + (x.url || "/"), urgent: /^urgent-/.test(x.tag || "") }));
  return new Response(JSON.stringify({ now: Date.now(), name: user.name || "", items: out }), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

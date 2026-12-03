import { pollSocialLane, laneStatus } from "../../../../lib/social/lane";
import { pollWatch } from "../../../../lib/watch/pages";
import { pollNewsLane } from "../../../../lib/news-lane";
import { pollMailLane } from "../../../../lib/mail-lane";
import { pollDrawAlerts } from "../../../../lib/alerts/draws";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// One read of the followed accounts, called by the lane's clock (lib/social/lane-clock.js) with the
// server's own secret. Open in access.js; the secret is the check. The read is started and the
// answer given at once: a read with transcripts can take minutes, and the clock only needs to know
// it began (the lane page shows what it did).
export async function GET(request) {
  const secret = process.env.EDITING_SESSION_SECRET || "";
  const given = String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (secret && given !== secret) return Response.json({ error: "unauthorized" }, { status: 401 });
  const before = laneStatus();
  // ?backfill=7: one batch of the last 7 days' videos that have no card (call again until left is 0).
  const days = Math.min(14, Math.max(0, Number(new URL(request.url).searchParams.get("backfill")) || 0));
  if (days) {
    const st = await pollSocialLane({ reason: "backfill " + days + "d", backfill: days });
    const l = st.log && st.log[0];
    return Response.json({ ok: true, backfill: days, last: l || null, error: st.error }, { headers: { "Cache-Control": "no-store" } });
  }
  pollSocialLane({ reason: "clock" }).catch(() => {});
  // The official pages (lib/watch/pages.js) ride the same clock; the watch keeps its own ten minutes.
  pollWatch({ reason: "clock" }).catch(() => {});
  // The outlets' feeds and the labelled mail too: every source is read on the server's own clock,
  // whether or not anyone has the app open (each lane keeps its own interval).
  pollNewsLane({ reason: "clock" }).catch(() => {});
  pollMailLane({ reason: "clock" }).catch(() => {});
  pollDrawAlerts().catch(() => {});
  return Response.json(
    { ok: true, started: true, was_polling: before.polling, cards: before.cards, today: before.today, last_poll: before.last_poll, error: before.error },
    { headers: { "Cache-Control": "no-store" } }
  );
}

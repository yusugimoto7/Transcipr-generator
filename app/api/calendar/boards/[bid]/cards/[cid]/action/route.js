import { Lfor } from "../../../../../../../../lib/i18n";
import { guard, json } from "../../../../../../../../lib/editing/auth";
import { approveCard, archiveCard, copyCard, approvalValid, getBoard, checkId, addEvent, requestReview, rejectCard, canPublish } from "../../../../../../../../lib/calendar/model";
import { publishCard, resetChannel, platformPosting, dryRun, POSTING_OFF } from "../../../../../../../../lib/calendar/publisher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(e) {
  return json({ error: String(e.message || e) }, e.status || 500);
}

// approve | unapprove | request_review { note } | reject { note } | publish_now | retry { channel } | archive | copy { title }
// Approving and publishing are Hamed's (admin) alone. Publishing runs in the background: the page
// reads the result from the card.
export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const body = await request.json().catch(() => ({}));
    const admin = canPublish(g.user);
    switch (body.action) {
      case "approve":
      case "unapprove":
        return json({ card: await approveCard(g.user, params.bid, params.cid, body.action === "approve") });
      case "request_review":
        return json({ card: await requestReview(g.user, params.bid, params.cid, body.note) });
      case "reject":
        return json({ card: await rejectCard(g.user, params.bid, params.cid, body.note) });
      case "archive":
        await archiveCard(g.user, params.bid, params.cid);
        return json({ ok: true });
      case "copy":
        return json({ card: await copyCard(g.user, params.bid, params.cid, { title: body.title }) });
      case "publish_now": {
        if (!admin) return json({ error: Lfor(request)("فقط حامد منتشر می‌کند", "only Hamed publishes") }, 403);
        if (!platformPosting() && !dryRun()) return json({ error: POSTING_OFF }, 409);
        const b = await getBoard(params.bid);
        const card = b.cards.find((c) => c.id === checkId(params.cid));
        if (!card) return json({ error: Lfor(request)("کارت پیدا نشد", "card not found") }, 404);
        if (!approvalValid(card)) return json({ error: Lfor(request)("اول کارت را تأیید کن", "approve the card first") }, 409);
        await addEvent(card.id, g.user.id, "started publishing now");
        publishCard(params.bid, params.cid, g.user.id).catch((e) => console.error("[calendar] publish", e));
        return json({ ok: true, started: true });
      }
      case "retry":
        if (!admin) return json({ error: Lfor(request)("فقط حامد می‌تواند یک کانال را دوباره امتحان کند", "only Hamed can try a channel again") }, 403);
        await resetChannel(params.bid, checkId(params.cid), String(body.channel || ""));
        await addEvent(params.cid, g.user.id, `cleared ${body.channel} to try again`);
        // A post whose time has passed goes out now, not on the clock's next minute (Hamed, Dec 4
        // 2026: after «Try again» the card showed «Scheduled» and seemed to wait).
        {
          const card = (await getBoard(params.bid)).cards.find((c) => c.id === checkId(params.cid));
          const due = card && (!card.publish_at || new Date(card.publish_at).getTime() <= Date.now());
          if (due && approvalValid(card) && (platformPosting() || dryRun())) {
            publishCard(params.bid, params.cid, g.user.id).catch((e) => console.error("[calendar] publish", e));
            return json({ ok: true, started: true });
          }
        }
        return json({ ok: true });
      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    return fail(e);
  }
}

// Publishing approved cards. A card goes out on a channel only when Hamed's approval still covers
// its content (model.approvalValid), the channel is switched on, and it has not gone out there yet.
// Each channel is published on its own: one failure never blocks the others, and a failure is
// never retried by itself (a half-finished post must be checked by a person first).
//
// CALENDAR_DRY_RUN=true: every channel only pretends to post (for trying the calendar out).
// CALENDAR_PLATFORM_POSTING=true is the master switch for really posting to the networks. Until
// the team has tested every channel's credentials it stays off: the clock does nothing and
// "Publish now" is refused, and a finished post leaves the app only by download or Google Drive.

import { list } from "../editing/store";
import { appUrl, localCopy } from "./media";
import { CHANNELS, approvalValid, effectiveCaption, getBoard, setPublish, addEvent, mediaItems } from "./model";
import { publishStateOf } from "./publishState";
import { igPageOf } from "./igAccounts";
import { notify } from "../push";
import * as x from "./channels/x";
import * as linkedin from "./channels/linkedin";
import * as instagram from "./channels/instagram";
import * as tiktok from "./channels/tiktok";
import * as youtube from "./channels/youtube";

export const ADAPTERS = { instagram, tiktok, youtube, linkedin, x };
const STALE_MS = 30 * 60 * 1000;
const MISSED_MS = 24 * 3600 * 1000;
const running = globalThis.__calendarPublishing || (globalThis.__calendarPublishing = new Set());

export function dryRun() {
  return process.env.CALENDAR_DRY_RUN === "true";
}

export function platformPosting() {
  return process.env.CALENDAR_PLATFORM_POSTING === "true";
}

export const POSTING_OFF = "Posting to the networks is switched off for now. Download the files or save them to Google Drive.";

export function autoPublish() {
  return platformPosting() && process.env.CALENDAR_AUTOPUBLISH === "true";
}

export async function channelStatus() {
  const out = {};
  for (const [k, a] of Object.entries(ADAPTERS)) {
    const s = await a.status();
    // The real state, even in test mode: a panel that says "connected" for an account that is not
    // connected would only be found out on the first real post.
    out[k] = { name: CHANNELS[k].name, ...s };
    // The exact return address this server sends to Google / TikTok; it must be registered there
    // letter for letter, or the sign-in stops with "redirect_uri_mismatch".
    if (s.connect || typeof a.authUrl === "function") out[k].redirect = `${appUrl()}/api/calendar/connect/${k}/callback`;
  }
  return out;
}

function pending(card) {
  // A test run does not count: the channel still goes out for real once posting is on.
  return Object.keys(CHANNELS).filter((k) => card.channels[k] && card.channels[k].on && (!(card.publish || {})[k] || publishStateOf(card.publish[k]) === "tested"));
}

// Publish every pending channel of one card. Returns the card's publish map.
export async function publishCard(boardId, cardId, by = "scheduler") {
  if (!platformPosting() && !dryRun()) throw new Error(POSTING_OFF);
  if (running.has(cardId)) return null;
  running.add(cardId);
  const startedAt = Date.now();
  try {
    const board = await getBoard(boardId);
    const card = board.cards.find((c) => c.id === cardId);
    if (!card) throw new Error("card not found");
    if (!approvalValid(card)) throw new Error("this card is not approved, or it changed after approval");
    const status = await channelStatus();
    for (const ch of pending(card)) {
      if (!dryRun() && !status[ch].connected) {
        await setPublish(boardId, cardId, ch, { status: "failed", error: `${CHANNELS[ch].name} is not connected: ${status[ch].detail}` });
        continue;
      }
      const files = mediaItems(card.media);
      if (["instagram", "tiktok", "youtube"].includes(ch) && !files.length) {
        await setPublish(boardId, cardId, ch, { status: "failed", error: `${CHANNELS[ch].name} needs a video or an image: add one to the post, then approve it again` });
        continue;
      }
      await setPublish(boardId, cardId, ch, { status: "publishing" });
      try {
        // a private Drive video is copied to disk before the platform is asked to fetch it, so its
        // first request is answered at once (lib/calendar/media.js localCopy)
        if (!dryRun()) for (const f of files) if (f.kind !== "image") await localCopy(f.url);
        const c = card.channels[ch];
        const res = dryRun()
          ? { id: "test-" + Date.now(), url: "", note: "test mode: not really posted" }
          : await ADAPTERS[ch].publish({ caption: effectiveCaption(card, ch), title: c.title, format: c.format, privacy: c.privacy, channel: c, media: card.media, boardId, cardId, market: ch === "instagram" ? igPageOf(card, board.labels) : undefined });
        await setPublish(boardId, cardId, ch, { status: dryRun() ? "tested" : "published", id: res.id || "", url: res.url || "", note: res.note || "" });
        await addEvent(cardId, by, dryRun() ? `test run on ${CHANNELS[ch].name}: not really posted` : `published on ${CHANNELS[ch].name}${res.url ? ": " + res.url : ""}`);
      } catch (e) {
        await setPublish(boardId, cardId, ch, { status: "failed", error: String(e.message || e).slice(0, 500) });
        await addEvent(cardId, by, `could not publish on ${CHANNELS[ch].name}: ${String(e.message || e).slice(0, 200)}`);
      }
    }
    const after = (await getBoard(boardId)).cards.find((c) => c.id === cardId);
    const pub = (after && after.publish) || {};
    // one notification per publish: where it went out and where it failed
    const okCh = Object.keys(pub).filter((k) => ["published", "tested"].includes(publishStateOf(pub[k])) && pub[k].at >= startedAt);
    const bad = Object.keys(pub).filter((k) => publishStateOf(pub[k]) === "failed" && pub[k].at >= startedAt);
    if (okCh.length || bad.length) {
      const names = (ks) => ks.map((k) => CHANNELS[k].name).join(", ");
      const { adminIds } = await import("../push");
      const why = bad.map((k) => `${CHANNELS[k].name}: ${String(pub[k].error || "").slice(0, 140)}`).join(" · ");
      await notify([card.created_by, card.approval && card.approval.by, ...(await adminIds().catch(() => []))], {
        title: bad.length ? ["انتشار پست ناموفق بود", "Post failed to publish"] : ["پست منتشر شد", "Post published"],
        body: [`${card.title || ""}\n${okCh.length ? "منتشر شد: " + names(okCh) : ""}${bad.length ? " ناموفق: " + why : ""}`.trim(), `${card.title || ""}\n${okCh.length ? "Published: " + names(okCh) : ""}${bad.length ? " Failed: " + why : ""}`.trim()],
        url: `/calendar?board=${boardId}&card=${cardId}`,
        tag: "card-" + cardId,
      }, { team: true });
    }
    return pub;
  } finally {
    running.delete(cardId);
  }
}

// A post still "publishing" this long after it started, with nothing posting it on this server,
// was cut off by a restart (Dec 4 2026: two env changes in a row restarted the server 29 s into the
// BC PNP reel and the card sat at «publishing» with no way to try again until the clock's 30 min).
const STUCK_MS = 10 * 60 * 1000;
export function stuckPublishing(p, cardId) {
  return !!p && p.status === "publishing" && Date.now() - (p.at || 0) > STUCK_MS && !running.has(cardId);
}

// Clear one channel's failed state so it can be tried again (admin, after checking the platform).
export async function resetChannel(boardId, cardId, ch) {
  const board = await getBoard(boardId);
  const card = board.cards.find((c) => c.id === cardId);
  const st = card && (card.publish || {})[ch];
  if (!st || !(["failed", "unknown", "missed"].includes(st.status) || stuckPublishing(st, cardId))) throw new Error("nothing to retry on this channel");
  const { [ch]: _gone, ...rest } = card.publish;
  const { update } = await import("../editing/store");
  await update(`calendar/boards/${boardId}.json`, (b) => ({ ...b, cards: b.cards.map((c) => (c.id === cardId ? { ...c, publish: rest } : c)) }));
}

// A scheduled post that did not go out for a reason outside one platform's answer (the time passed
// while the server was down, the server restarted mid-post, the post could not be started at all):
// told like a failed publish (Hamed, Dec 4 2026: «اگر پست شد بهم نوتیف بده، اگرم فیل شد به هر دلیلی باز
// بهم نوتیف بده»), to whoever made and approved the card and the admin.
async function tellNotPosted(boardId, card, why) {
  const { adminIds } = await import("../push");
  await notify([card.created_by, card.approval && card.approval.by, ...(await adminIds().catch(() => []))], {
    title: ["انتشار پست ناموفق بود", "Post failed to publish"],
    body: [`${card.title || ""}\n${why[0]}`, `${card.title || ""}\n${why[1]}`],
    url: `/calendar?board=${boardId}&card=${card.id}`,
    tag: "card-" + card.id,
  }, { team: true }).catch(() => {});
}

// One pass of the scheduler: everything approved and due goes out; a post that was in progress
// when the server restarted is marked "unknown" for a person to check, never re-posted.
export async function tick() {
  const now = Date.now();
  const report = { due: 0, published: 0, stale: 0, missed: 0 };
  // Off means nothing is posted and nothing is marked missed: posts wait for the switch.
  if (!platformPosting() && !dryRun()) return { ...report, off: true };
  for (const { data: board } of await list("calendar/boards/")) {
    if (board.removed_at) continue;
    for (const card of board.cards) {
      for (const [ch, st] of Object.entries(card.publish || {})) {
        if (st.status === "publishing" && now - st.at > STALE_MS && !running.has(card.id)) {
          await setPublish(board.id, card.id, ch, { status: "unknown", error: "the server restarted while posting; check the platform before trying again" });
          report.stale++;
          await tellNotPosted(board.id, card, [`سرور وسط انتشار در ${CHANNELS[ch].name} ری‌استارت شد؛ قبل از دوباره زدن، خود ${CHANNELS[ch].name} رو چک کن.`, `The server restarted while posting on ${CHANNELS[ch].name}; check ${CHANNELS[ch].name} before trying again.`]);
        }
      }
      if (!card.publish_at || !approvalValid(card) || !pending(card).length) continue;
      const at = new Date(card.publish_at).getTime();
      if (at > now) continue;
      if (now - at > MISSED_MS) {
        for (const ch of pending(card)) await setPublish(board.id, card.id, ch, { status: "missed", error: "the publish time passed more than a day ago; publish it by hand or change the time" });
        report.missed++;
        await tellNotPosted(board.id, card, ["زمان انتشار بیش از یک روز پیش گذشت و پست نرفت؛ دستی منتشرش کن یا زمانش رو عوض کن.", "Its time passed more than a day ago and it did not go out; publish it by hand or change the time."]);
        continue;
      }
      report.due++;
      try {
        await publishCard(board.id, card.id);
        report.published++;
      } catch (e) {
        // one card that cannot start must not stop the others; the team hears why
        await tellNotPosted(board.id, card, [`انتشار شروع نشد: ${String(e.message || e).slice(0, 160)}`, `Could not start: ${String(e.message || e).slice(0, 160)}`]);
      }
    }
  }
  return report;
}

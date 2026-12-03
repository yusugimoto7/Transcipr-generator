// The notification of an urgent story (lib/alerts/desk.js decides which): to everyone who works
// on topics, on the phone and in the notification centre, opening the topic itself. Its words are
// the card's own title and source; the tag starts with "urgent-" so the desktop tray app
// (public/tray) can tell these from the notifications of finished jobs.
//
// The store and the accounts are imported when needed, like the lanes do, so nothing of them is
// bundled where a lane's module is.

import { keyOf } from "../workspace.js";

function short(s) {
  let h = 0;
  for (const ch of String(s || "")) h = (h * 31 + ch.codePointAt(0)) | 0;
  return Math.abs(h).toString(36);
}

export async function alertTeam({ card, where = "" }) {
  if (!card || !keyOf(card)) return 0;
  const [{ notify }, { allUsers }, { accessOf }] = await Promise.all([import("../push/index.js"), import("../editing/auth.js"), import("../editing/access.js")]);
  const people = (await allUsers().catch(() => [])).filter((u) => u && u.active !== false && accessOf(u).includes("topics")).map((u) => u.id);
  if (!people.length) return 0;
  const from = where || card.source_name || "";
  return notify(
    people,
    {
      title: card.advisory ? [`اعلام در راهه · ${from}`, `Announcement coming · ${from}`] : [`خبر فوری · ${from}`, `Urgent · ${from}`],
      body: [card.title_fa, card.source_title || card.title_en || card.title_fa],
      // the topic itself: the page opens it once its deck has the card
      url: "/?t=" + encodeURIComponent(keyOf(card)),
      tag: "urgent-" + short(card.source_url + "|" + keyOf(card)),
    },
    { team: false }
  );
}

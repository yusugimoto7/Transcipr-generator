// "An official source just published this": a notification to everyone who works on topics, the
// moment a card is made from an official page (lib/watch/pages.js) or from a followed account the
// Sources sheet marks as Government (lib/social/lane.js). Hamed, Dec 3 2026: the accounts that are
// first are the ones that hear at once; a card waiting in the list is found hours later.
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
      title: [`تازه از منبع رسمی · ${from}`, `New from the official source · ${from}`],
      body: [card.title_fa, card.source_title || card.title_en || card.title_fa],
      // the topic itself: the page opens it once its deck has the card
      url: "/?t=" + encodeURIComponent(keyOf(card)),
      tag: "official-" + short(card.source_url + "|" + keyOf(card)),
    },
    { team: false }
  );
}

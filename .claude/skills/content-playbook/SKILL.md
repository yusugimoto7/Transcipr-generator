---
name: content-playbook
description: Everything the team (Hamed and the editors) has taught about making and designing Sugimoto Visa content, across every part — topics, Lexbase, ideas, Farsi scripts, English scripts and video, Telegram post, blog article, carousel, story, pictures and publishing — plus what went wrong and how it was fixed. Read before changing any prompt, any generated-content format, any design, or any publishing step, and add to it whenever the team gives new feedback.
---

# Sugimoto Visa content playbook

One place for the lessons learned while making content with the Topic Engine. The
feature skills hold the detail for their part (`carousel-design`, `instagram-story`,
`video-benchmarks`, `lexbase-court-outcome`); this file is the whole picture.
**When the team gives feedback, add it here (and to the feature skill) in the same commit
as the change**, in the team's own words where possible, with the date.

## 0. Rules over everything

1. **Grounding is non-negotiable.** Every fact in every output (card, script, post, article,
   slide, story page, picture text) must be in fetched source text. Never write from a
   headline alone; a thin source is dropped, not padded. Invented facts are the worst bug.
   One function decides the source text for every step: `lib/grounding.js` `sourceTextFor`.
2. **Editor notes are framing, not facts.** A note sets angle, emphasis, length and design.
   It is never a source of facts (`editorNoteBlock` in `lib/custom-news.js`). Prompts say so.
3. **The brand's own voice.** Never «طبق منبع», «بر اساس گزارش», "according to the source".
   No sales lines, no «دایرکت», «لینک در بیو», «ذخیره کنید» in news content. Only the
   carousel's last slide carries the consultation line.
4. **Nothing is published by itself.** Each output is started from its own tile. The Telegram
   news post goes to @sugimotovisa only from its own Send button after a confirm; carousels and
   stories go to the content calendar, where nothing reaches Instagram/TikTok without Hamed's
   approval of that exact content (`contentHash`). Never weaken this.
5. **Slow work runs as server jobs** (`lib/jobs.js`, `startJob` in `app/page.jsx`), never awaited
   in a click handler: phones freeze pages when you switch apps.
6. **The main point first** (Hamed, Nov 25 2026, after a script and a story on «Forecast – 14,702,000
   Temporary Residents in 2027» listed the table's footnotes and never said the number: "what you made
   is entirely different from what this item is about; review the writing process fundamentally").
   Three things had gone wrong, and each has its own fix:
   - the item's table was a picture in the PDF, so its figures were not in the source text at all:
     `lib/newsletter/figures.js` now finds every picture on a Lexbase page (ink outside the lines of
     text), a vision model copies what is written in it, and the words go into the item's text where
     the picture is printed, marked «TABLE OR FIGURE … read from the picture»;
   - the item's own heading, which held the number, was not part of its text: an item's text now starts
     at its heading (`withFullTexts`);
   - no writer was told which part of the source is the point, so a source with long notes was retold
     as its notes: `lib/brief.js` decides the point once per topic (the source's headline claim with its
     figures, what it shows, at most two notes on how to read it; every figure checked against the
     source) and `briefBlock` goes into the script, story, Telegram, carousel and article prompts.
     The topic page shows it over the script («🎯 حرف اصلی این مطلب») and warns when the source text
     lacks what its heading promises. Notes and caveats take one or two sentences after the main point,
     never the whole piece. The brief is never a source of facts.

## 1. Farsi language — every Persian output

- **Persian names first, English in parentheses the first time** (Oct 2026: "always name the
  Farsi names for specific words like IRCC, it should be اداره مهاجرت کانادا, put the English
  names in parenthesis if needed").
- **One glossary for every part** (Hamed, Oct 26 2026: "when we say work permit in English, in
  Farsi call it اجازه کار; do not use other words"; it must cover scripts, posts, carousels, video
  editing, motion graphics, everything). `lib/glossary.js`: ~285 terms taken from the site's own
  pages (sugimotovisa.com/pr/, /pr/pnp/, /immigrate-to-canada/) plus the legal and European terms
  already in use. Each term has one Persian name (`fa`), an acronym (`abbr`), a spoken short form
  allowed after the first full mention (`spoken`), and forms never to use (`avoid`). Decisions
  taken when the list was made, to change in the Sheet if Hamed wants otherwise: permits are
  «اجازه» (اجازه کار، اجازه تحصیل، اجازه کار پس از تحصیل، اجازه کار آزاد), Express Entry is
  «اکسپرس اینتری» (the site's main spelling, not «انتری»), visitor visa is «ویزای توریستی», job
  offer is «پیشنهاد شغلی» (spoken «جاب‌آفر»), draw is «قرعه‌کشی», stream is «استریم», work
  experience is «سابقه کار», ECA is «ارزیابی مدرک تحصیلی».
- The team edits the glossary in its own Google Sheet («Sugimoto Visa – Glossary», the id in
  `lib/glossary.js`, shared by link, read as CSV), not in code; the file is the seed and the fallback. Every writing step appends `await glossaryBlock(lang)` after the lessons;
  the synchronous prompt builders carry only `TERM_RULE` (`lib/prompts.js`). English output gets
  the official English names and acronyms from the same list. A new term goes into the Sheet (or,
  for a new deploy, into `BUILTIN` and then `POST /api/glossary {seed:true}`), never into one
  prompt only. Voice samples in the prompts are tone only and may still show older forms.
- **Coverage check** (Oct 26 2026): every model call that writes Persian or English for people is
  listed in the commit that added the glossary; a new one must append `glossaryBlock`. Fixed
  wording in code (the draws poster's templates, screen labels, option values that become prompt
  fields, the Wizard's brand context) was changed to the glossary's words by hand. Search-side
  lists (`lib/candidates.js` matchers, `lib/ideas/seeds.js` autocomplete seeds, the WordPress
  related-page search) keep the spellings people type or the site's older pages use, with the
  glossary's word added first.
- **Video Editing**: the app writes `glossary/terms.json` on `editing-data` (terms, the rule text in
  both languages) before every worker dispatch and names it in the payload (`glossary`). The
  subtitles, storyboard and motion-graphics steps run in english-sugimotovisa and must read that
  file and spell every term as it says; until that repo does, those steps do not use the glossary.
- In scripts, specialised vocabulary keeps the original English phrase in parentheses.
- Never a bare English acronym as the name of something. People's names stay as written.
- Express Entry draw results are not topics (covered elsewhere).

## 2. Topics and sources

- Topic supply: harvested pool (`scripts/harvest.mjs` → `harvest-data`), select, fetch real
  text, write cards from that text only. Most recent first in the list.
- Social lane (Hamed, Oct 27 2026): the followed accounts' posts are the team's main supply —
  Hamed wants at least 20 new titles a day, 15 of them from social media, and a creator's video
  on the deck within minutes of going up. So every post of those accounts gets a card by itself
  (`lib/social/lane.js`), written from the video's transcript, never from its cover picture or
  its caption alone; the model skips ads, testimonials and greetings and says why on
  `/api/social-lane`. The card is the brand's own subject, not a quote of the creator.
- Same story from several outlets → one topic with all sources shown (`lib/similar.js`).
- **Provincial draws come from the province itself** (Oct 17 2026: "search and bring the
  original updates from their provinces"). `lib/provinces.js` finds the province's official
  results page (PEI, BC, Ontario, Manitoba, Saskatchewan, Alberta, Nova Scotia, New Brunswick,
  NL) and uses it only when it really holds that draw (the invitation count next to a date
  within a week before the news). It then goes first in the source text, ahead of the news
  report, and the story is told and photographed from it. To add a province or a moved page, edit
  `PROVINCES` and test with a real draw (a wrong URL silently falls back to the news site).
  Known: PEI's site answered 403 to our cloud machine; check from Render.
- Editors' own news: links (≤5) and/or pictures (≤5) + a note → one grounded card. Pictures are
  transcribed word for word first (`lib/image-text.js`); the transcription is the source.
  Minimum text: 200 characters from pages, 80 from pictures alone.
- **Research makes a card only when its pages answer the idea** (Oct 24 2026: "when it can't
  find the material exactly, why does it put up a topic that wastes my time?"). A research card
  on "why the mandamus bid failed" came from a Federal Court page that gave the app only its
  menu; the card took its "reasons" from the search's own pitch and the script then had to say
  the reasons were unknown. Now: every research card is read again against the text it came
  from (`supported` in `lib/idea-research.js`) and dropped, with the reason shown under
  «استفاده نشد / Not used», unless the text itself carries the answer the idea promises and every
  fact on the card. A page of menus and links counts as unreadable (`hasSubstance` in
  `lib/news.js`), and court decision pages (decisions.fct-cf / fca-caf / scc-csc) are read
  through their `?iframe=true` view, which holds the whole decision.
- **A thin page gets more trusted material, not a hollow post** (Oct 26 2026: a card on proving a
  genuine relationship rested on a canada.ca page that lists no documents, and the script only said
  so: "if that page doesn't have it, research related pages on IRCC's site or other reliable sites
  like CIC News and Immigration News, and name the sources at the bottom"). Before a topic's first
  piece is written, a model judges whether its own text answers what the card promises; if not,
  the search model finds 2-4 pages on `TRUSTED_HOSTS` only (`lib/supplement.js`), the app reads
  them, and every writing step uses them after the main source. The script shows the search while
  it runs and lists the extra sources under it; if even those fall short, it says what is missing.
  Older scripts get a «نوشتن دوباره، با تحقیق بیشتر» button; a script note rewrite runs the check too.
- **A researched idea is a whole subject, found part by part** (Oct 26 2026: "cheapest and most
  expensive cities in Canada" became a script on two-bedroom rents from one StatCan page; "why
  only that? ChatGPT writes about many cities"). Why it happened: the search asked for pages
  "about the idea" and found one; the card was written from that page; the script then saw at
  most 4,500 characters of source text (shared between pages when there were several), and its
  prompt treated every topic as one news item. ChatGPT writes from memory, this app only from
  fetched text, so the fix is to fetch more, not to loosen grounding. Now: `outlineOf` breaks the
  idea into 3-6 parts, the search asks for a page or two per part (official statistics first), up
  to 6 pages are read, the card is about the whole subject (`whole`), the topic carries `outline`,
  every writing step gets ~3,000 characters per page (`sourceTextFor` budget, prompt caps raised to
  12-18k), and `outlineBlock` tells the writer to cover every part with its figures, say in one line
  when a part has no data, and never fill one in. The page lists the parts above the script.
- Topic links `/?t=<key>` open in a new tab; Back/Forward stay in the app.
- **Who is first, and why (study of Dec 3 2026, 2,306 pooled items, Oct 18 to Dec 1).** Nobody has
  a hidden source. News comes out of a few places: IRCC's own X account and news releases, its
  Notices and Program delivery updates pages, the provinces' update pages, the Gazette, court
  decisions, media advisories ("the Minister will announce…"), and channels no tool can read
  (IMMReps answers, CAPIC meetings, a practitioner's own clients reporting invitations). Kubeir
  Kamal is first because he watches IRCC's account and those pages and asks his followers; CIC News
  has reporters and ATIP requests and is within half an hour of a big release but two days late on
  a small notice; Immigration.ca, INC News and ImmigCanada rewrite 1 to 3 days later; Yalda Ghani
  is hours behind Kubeir but first in Persian. We followed the retellers, a median 4.5 hours after
  each post. Hence the official pages watch (`lib/watch/pages.js`): the source itself, read every
  ten minutes, a card and a notification at once. A card with the «منبع رسمی» badge is the thing
  to work on first; being first in Persian is the goal. When adding sources, prefer the place the
  news comes out of over an outlet that reports it.
- **What is a notification (Hamed, Dec 3 2026).** Every source is read every five minutes on the
  server, whether or not the app is open. A notification is only for news that is urgent and new
  to us: the urgent desk (`lib/alerts/desk.js`) judges each batch and tells the team once per story,
  whichever source brought it first, and never a story the followed sources already carried in the
  last week (first-hand only: Dec 3 2026, an outlet's write-up of three-day-old Ontario draws was
  told as urgent and Hamed objected). Express Entry rounds, OINP draws and BC PNP draws are told
  at once; no other province's draw is, Alberta included. A changed rule, fee, cap or deadline, a new or closed pathway, a practice-changing court decision and «اعلام در راهه» (a minister
  will announce something on immigration) are urgent; explainers, opinion, reminders, statistics
  and federal Express Entry rounds are not. If the team says there are too many or too few
  notifications, change the criteria in `urgentDeskPrompt`, not the lanes.
- A mark («برای کار») does not move a card in the list (Dec 3 2026); it is found by its filter.
- Email as a source: only what Hamed puts under the Gmail label «Topic Engine» is read, and a card
  never carries anything of one client's file.

## 3. Lexbase newsletter

- **Every** item of an issue becomes a card (≈40: policy notes + court decisions), not a
  shortlist. Items about **Iran / Iranians, study permits, Start-up Visa** are always first
  (`focusOf`). Cards are stored in the Sheet so they survive restarts; new issues appear on open.
- Court items carry Allowed/Dismissed from the decision text (see `lexbase-court-outcome`).
- The Original text tab shows the whole issue on request.

- **Lexbase scripts are informative reports, not news** (Oct 20 2026, with 16 of the team's own
  stories as samples: «دادگاه فدرال کانادا فلان حکم را صادر کرد… نه اینکه بگیم اگر برای مجوز کار
  اقدام می‌کنید این خبر برات مهمه»). `lexbaseScriptPrompt` in `lib/prompts.js`: open with the ruling or
  the document («دادگاه فدرال کانادا درخواست … را رد کرد»، «محتوای آموزشی افسران اداره مهاجرت…»،
  «سؤال از اداره مهاجرت: … پاسخ: …»), then the case, IRCC's argument, the judge's answer, the case
  name. No "if you are applying", no "this matters to you", no advice, no consultation line; the
  court outcome label is never contradicted.
- A card was once scripted from another case with the same issue + number (two issues in one month
  share the month key); `findLexbaseItem` now checks the CanLII link or the stored text.
- **A court item's case comes from its own text, never from the split model** (Oct 21 2026). The
  split had given Kumar's summary (2026 FC 1138) the citation 2026 FC 1109, an Iranian applicant's
  case, and Raeisi Ardali's card then showed Kumar's text as its original. Now: the citation is the
  first one in the item's excerpt (`citationOf`), a court card finds its item only by that case or
  its stored text (never issue + number alone), stored deck cards are re-keyed (`lexdeck2`), and when
  no item is found the card's stored Lexbase text is used, not the CanLII page.

## 4. Ideas (evergreen explainers)

- Not news: grounded on the official canada.ca page stored by the harvester (`page_id`); every
  prompt switches framing on `topic.evergreen`. Demand signals: Google/YouTube autocomplete
  (EN+FA), IRCC Help Centre questions, Reddit, site titles.
- Weekly batch, cached on the device and stale-while-revalidate on the server: the tab must open
  instantly (it once took 30 s after every restart — fixed with caching).
- Remakes of our own best posts (Hamed, Nov 19 2026: asked "how can we have better ideas", chose
  option 3, «گزینه سوم رو فعلا فعال کن»): «♻️ بازسازی بهترین‌های خودم» at the top of the Ideas tab
  lists the voice study's carousels (2021 on) and last hundred videos by likes + 3 × comments, the
  top three not yet remade marked ⭐ as the week's picks. «♻️ نسخهٔ امروزی» makes one card on the
  same subject and angle (`lib/remakes.js`, job `remake`). The old post is our own words, so subject,
  angle and examples may be reused, but its rules, numbers and dates may be stale: when it rests on
  rules, 2-4 current trusted pages are found and read, and every fact comes from them (the editor's
  note says so to every later step); with no page found, no card. A post about the migrant's mind
  needs no page. Remade posts are kept in `remakes/made.json` on `editing-data` and leave the list;
  the card carries `remake` (date, likes, link to the original, a ♻️ tag on the list) and sits in
  Studio → Research.
- Nov 20 2026 («یه سریاش بسیار بیربطن»): the list had led with the page's own «کلمه مشاوره رو کامنت
  کنید» posts, «راه‌های ارتباط ما» and a client's story, because likes alone ranked them. Now a model reads
  the best 120 once each and keeps only posts that teach something about immigration (a rule, programme,
  process, mistake, refusal reason, number, a migrant's real choice); calls to comment or DM, contact
  details, testimonials, greetings, announcements and draw results are left out. Each kept post is listed
  by its subject in one Persian line, and a video is judged by what it says, not its caption.

## 5. Scripts (Farsi + English)

- **Scripts are never written by themselves** (Hamed, Nov 11 2026: "when I open a topic I first need to see the original text; then, if I want, I click to generate the script"). A topic opens on its Original text; scripts start only from ✓ or the «نوشتن اسکریپت» button there.

- Farsi script: spoken, specific, the fact first; English terms in parentheses; glossary names
  (`glossaryBlock`, also on the English script, the hook options and the note rewrites).
- **Hamed's voice (Nov 1 2026; skill `sugimoto-voice`, code `lib/sugimoto-voice.js`).** The script
  guide was a news template (hook, what was announced, soft call to act) with a four-sentence voice
  sample, so scripts read as news summaries. Now the Persian and English script prompts follow his
  chain of thought from 44 of his own reels (situation / number against last time / common misreading
  as the opening; the cases split; each case's consequence; the downside; the decision handed back;
  one comment word), 250–400 Persian words when the source holds that much, with two of his whole
  explainers as voice samples (Persian prompt only). The Persian script ends with a comment word for
  the one sugimotovisa.com page that fits the topic (else «مشاوره»), shown with that page under the
  script for the DM tool; English closes on the bio link. The model never invents a case of ours and leaves no
  bracketed slot or note to the team in any text (Hamed, Nov 22 2026: the «[پروندهٔ مشابه ما…]» line reached a
  story; `PLACEHOLDER_RE` in `lib/clean-text.js` also strips it from older texts).
- English script: must really be English (a Persian "English" script is detected and rewritten).
- "Change the script" note + Regenerate (e.g. "more details", "shorter") rewrites from the same
  source text, keeping what the note does not ask to change.
- After a deploy the saved script is always loaded; a failed write offers a retry button.

- **Three hook options under every script** (Hamed, Oct 24 2026, from the instagram-agent-skill review; `lib/hooks.js`): after a script is written, a short call writes three other opening lines, each from a different pattern (`HOOK_PATTERNS`: number, decision, date, who it hits, before/after, common mistake, the question, exception, cost, mid-story), each a fact from the source. `hookProblems` marks the weak ones (greeting, preamble, asking for attention, longer than ~3 s, nothing concrete). It filters, it does not pick winners. Hooks are saved apart (`hooks_fa`, `hooks_en`), so they are never read out in the English video.
- **A note under each script** (Oct 24 2026: "a place to give a prompt to change or modify the
  script, like the story and post notes"). The note box under the Persian or English tab rewrites
  that tab's script (job `script_fix`, `script_fix@en`): the full script prompt again, with the
  current script and the note after it, so format, voice and length rules still hold and every
  fact still comes from the source only (a note asking for something the source lacks is left
  out). The other language's script is kept; opening-line options are made again. "Learn from
  this note" stores a `script` rule for every later script.
- **Write the scripts again in a chosen tone** (Hamed, Nov 15 2026: "a button to regenerate the
  scripts and choose the لحن", asked from the carousel's slide text). «↻ نوشتن دوباره اسکریپت‌ها ·
  انتخاب لحن» over the scripts and over a carousel: pick the voice (حامد / تیم / کلاس درس) and, if
  wanted, the tone in words (quick picks: خودمونی‌تر، رسمی‌تر، کوتاه‌تر، پرانرژی‌تر، آرام و مطمئن،
  ساده برای تازه‌کارها). Both scripts are written anew in that voice, replacing only that voice's
  version. The tone shapes only how it is said (rhythm, sentence and total length); the chain of
  thought stays and facts come only from the source. Over a carousel the slide text is then cut
  again from the new script (text only, so it is checked before design; the earlier drawn version
  stays behind «نسخهٔ قبلی»). The carousel has its own button too («برای کروسل دکمه بذار», same day):
  «↻ نوشتن دوباره متن کاروسل · انتخاب لحن» rewrites only the slides from the carousel on screen in
  the chosen voice, tone and slide count (scripts untouched), or the scripts too, with the slides cut
  again from them.

## 6. Telegram news post

- **Voice (Nov 1 2026):** the brand's own 2025 posts replace the other channel as the model (skill
  `sugimoto-voice` §2): the news with its number in one line, 🔹 details, «باید ببینیم…» when not
  known, 📌 a one-line takeaway, at most 🚨 ⚠️ 📌 🔹. Before that:
- **Voice (Oct 21 2026, replaces the neutral "clean news" tone):** a friendly lawyer posting himself,
  first person and colloquial, like the Persian channel the team showed as the model («نکته اینجاست»،
  «قسمت جالبش اینه که…»، «این سؤال داره زیاد پرسیده میشه»، «فکر کنم…»). Short: 2–5 short paragraphs,
  the point first, a bold first line optional, at most one emoji. Terms as Persian speakers in Canada
  say them (CEC، ناک کد، ال‌ام‌آی‌ای) with a short explanation when unfamiliar. An opinion may only follow
  from the source's facts and never adds a number, date or claim. A short English line from the source
  may be quoted word for word. Still no sales lines, no "according to the source", no hashtags.
  `TG_VOICE` / `TG_RULES` in `lib/prompts.js`.
- Written by the strongest model (`OPENAI_POST_MODEL`, default gpt-5.6-sol), because short + colloquial
  + exact needs it; picking the related link stays on the cheap model.
- Only the genuinely related sugimotovisa.com page (or none).
- Edited **in the app, not in Telegram** (Oct 2026): text box with `**bold**`, rewrite with a
  note, Save, then "ارسال به @sugimotovisa". One 4:5 picture (1088×1360) in the carousel style
  with the post's headline, logo composited; ↻ redraw and ✏️ edit under it.
- ≤1000 characters → one photo message with caption; longer → photo, then the text under it.
- The picture is **uploaded as a file** (multipart), never handed to Telegram as a link: on Oct 17
  2026 the Send button "did nothing" — Telegram's fetcher can be refused by the site storing the
  image, and the error was shown at the top of the panel, out of sight. The outcome of a send is
  now shown right under the button. `telegram_send` needs the "publishing" access.

## 7. Carousel

- **The carousel is the script on slides** (Hamed, Nov 11 2026: "carousels must be based on the script that was written, not a different AI with different concepts"). When the topic has a script in the carousel's language, the slides take its hook, its points in its order, its examples and its close, and the script model writes them. Facts still come only from the source text: a line of the script the source does not hold is left out. With no script yet, the carousel is written from the news.
- **Word for word, and the same close every time** (Hamed, later on Nov 11 2026: "the script's words read like mine when I pick Hamed, but the carousels and stories came out in another tone; I want the text exactly as the script"). With a script, the slides are the script itself cut by rule, no model: the first sentence is the cover, the rest goes over the middle slides (each slide's first sentence its heading), and the script's spoken comment-word close is left out. The last slide is always «مشاوره با آقای حامد سوگیموتو» / «کلمهٔ «مشاوره» رو کامنت بگذار.», never "Sugimoto Visa's consultants"; a carousel written from the news ends on the same line. English carousels name Hamed but keep the bio link (Oct 24 2026 rule).

Text (`NEWS_RULES` in `lib/carousel.js`, the Wizard's carousel prompt):
- **Hook = the news itself** (the number, decision, date). Never address the reader: no
  «این آمار برای شما چه معنی دارد؟», «برای شما», «آیا شما هم…», no question hooks (Oct 2026:
  "do not write the post in a way that what to do FOR YOU… make the hook on the news itself").
- **Completeness**: every number, date, named body and exception in the source appears; never skip
  the main subject (the team caught a carousel that skipped the whole point of the news).
- **Exact names and roles**; never promote a title.
- **One complete unit per card**: a short paragraph, or bullets that are each complete. Never one
  sentence split across three boxes (Oct 2026 feedback).
- Caption: the fact first, then 🔹 details. No "send this to…", no closing question.
Design (`carousel-design` skill): 4:5 at 1088×1360, gpt-image-2 with the brand's own carousels as
style references (style only), white + deep teal #0d4f4b + cream #f3e3c3 + mint pills, rounded
cards with teal icons, a different kind of picture per slide (`VISUALS`), **no hijab or head
covering ever, people at most in the background**, bottom strip left empty and the **logo
composited bottom-centre** (never drawn by the model).
Working with it: preview lightbox; download every slide as its own file (not a zip); "note for
the next version" + Redo that revises the current set (a plain redo made near-identical sets);
✏️ under each slide changes **only that slide** from the current image; ↻ draws it fresh.
Parser is tolerant of Persian digits/markdown around `===SLIDE n===`, with retries and a fallback
model — a carousel once failed entirely because helper functions were deleted by accident: run the
undefined-identifier eslint check after editing `lib/carousel.js`.

- **English carousels end with the bio link** (Hamed, Oct 24 2026): the last slide's only call to action is "Tap the link in our bio to book a consultation with Sugimoto Visa." (`CTA_TEXT_EN` in `lib/wizardPrompts.js`); never "comment the word", no Persian word in an English slide. The first English carousel said: comment "مشاوره".

- **Carousel shape** (Hamed, Oct 24 2026, from the instagram-agent-skill review; `carouselShape` in `lib/carousel.js`): cover headline at most 6 English / 8 Persian words; other slides aim for about 25 English / 35 Persian words, but completeness wins and a fact is never dropped; with 6 slides or more the second-to-last is a stand-alone RECAP (the screenshot slide) and the last stays closing line + consultation line. Each slide's text goes to Instagram as its alt text.

## 8. Story (Instagram fact story)

- **The story's text is the script, word for word** (Hamed, Nov 11 2026: "the script is very good but the story is unrelated; I want exactly the script"). Split across the pages by rule, the comment-word close left out; only the highlighted source sentences are picked by a model.
- **Two parts per page, nothing cut** (Hamed, Nov 11 2026, with his own one-page story: the first paragraph above the screenshot, the second under it). The whole script goes over the pages; each page is cut near its middle at a paragraph break, else at a sentence end. The type steps down for long text instead of cutting it; a page's typed text keeps up to 1600 / 2600 characters (it was cut at 140, and the top half came out cut off).

Full detail in `instagram-story`. Essentials:
- 1–4 pages (1 by default). Each page: short Farsi fact in the reference stories' spoken voice,
  a **real screenshot of the original** (Lexbase PDF page or the web page) with the proving
  sentence highlighted, the explanation in white text boxes below it.
- The quote must be found in the source text before anything is drawn; the screenshot is a
  photograph, never an image model's drawing; screenshots only when a story is made.
- **No website header/masthead on the screenshot** (Oct 17 2026: "it should not put header of
  the news website! It's weird"). Removed for every story, old ones included.
- Draws are photographed from the **province's official page** when one holds the draw; a table
  line is shown as the table's header row + that row highlighted (one cell alone means nothing).
- Flat colour background, purple #8a3893 default; Vazirmatn 800; no logo, no frames.
- ✏️ on a page changes only that page's **text** (typed, or an instruction rewritten from the
  source); the screenshot is never edited by an image model.

## 9. English video

- Options sheet → n8n workflow (HeyGen) → reports back to `/api/video/callback`. Benchmarks in
  `video-benchmarks`. "Change the script" note + regenerate before sending.
- Video editing rules live in english-sugimotovisa, never in this app: only pauses, false starts
  and retakes are removed.
- **Dec 5 2026 (Hamed, comparing a twin video spoken by HeyGen's own text-to-speech with a dub of his
  real footage: he prefers how the dub speaks; and "bring these videos into Video Editing as projects
  so I can edit them")**: the English video is now a Video Editing project of start `twin`. The worker
  in english-sugimotovisa voices the script the dub's way (one clip per sentence in his approved voice,
  the shared speed and pauses of `config/video_process.json`) and the twin lip-syncs to that track;
  no HeyGen captions (subtitles are the project's Subtitles step). The n8n workflow is only the
  fallback (`TWIN_VIDEO=n8n`, or Video Editing off). A twin video HeyGen already made is brought in
  as it is with «آوردن به تدوین ویدیو» on the topic's video panel. What went wrong before: the twin
  video lived only on the topic and in HeyGen, so it could not be reviewed, cut or subtitled with the
  rest, and it spoke at another speed and rhythm than the dubs.

## 10. Pictures in general

- Every generated picture has ✏️ under it to change **that picture only** with a prompt, plus
  ↻ to draw it again. Carousel slides and the Telegram picture: `editPicture` (the current image
  goes to `images.edit`; the logo is composited again over the same spot). Story pages: text only.
- Pictures are kept in the WordPress media library; if WordPress refuses, they live in memory
  until a restart and the page says so.

## 11. Publishing and the calendar
- **Three Instagram pages** (Hamed, Oct 24 2026): @sugimotovisa (Persian, Canada), @sugimotovisa.europe (Persian, Europe), @sugimoto.visa (English, Canada and Europe). English content goes to @sugimoto.visa by default; the composer's Instagram page field can change it.

- Under carousels and stories: **🗓 Schedule** / **🚀 Post right away** to the content calendar
  (`app/CalendarButtons.jsx`), not Telegram buttons (Oct 2026). Hamed's click approves after a
  confirm; anyone else's goes to him as "Waiting for approval".
- Approval covers captions + media of the switched-on channels; any change needs a new approval.
- **Posting to the networks is off for now** (Oct 18 2026: "disable the automatic posting on platforms; only we have options to download on computer or upload on Google Drive; after testing credentials we can enable"). `CALENDAR_PLATFORM_POSTING` is the master switch; each post has "Download to this computer" and "Save to Google Drive". Enable only after every channel's credentials are tested.

- **Reel captions from Video Editing** (Hamed, Dec 23 2026, on the ATIP reel). A first caption that retold the
  whole video step by step was rejected: «کپشن اینقدر نباید طولانی باشه … انگار کل ترانسکریپت صحبت‌های من رو
  نوشتی، خلاصه باید بیاری در حد یکی دو تا پاراگراف کوتاه و بعدم 3 تا هشتگ. از کلمه مهاجرت هم استفاده نکن»; the
  short one in spoken first person was rejected too: «کامل رسمی باشه». So a reel caption is: a summary in one or
  two short paragraphs (about 500 characters), formal written Persian («می‌خواهید»، «است») in Sugimoto Visa's
  voice, Hamed named only in the third person («آقای حامد سوگیموتو … توضیح می‌دهند»), one ask (the video's own
  comment word if it has one, else booking a consultation from the bio link), then exactly 3 hashtags, and never
  the word «مهاجرت» in any form («اداره مهاجرت» → IRCC, #ویزای_کانادا instead of #مهاجرت_کانادا). Facts only
  from the video. The approved example:
  > ویزا یا پرمیت کانادا دریافت کرده‌اید و می‌خواهید از کنسل یا هلد نشدن آن مطمئن شوید؟ در روزهای اخیر، ویزا و
  > پرمیت شمار محدودی از افراد کنسل شده یا برای بررسی بیشتر موقتاً هلد شده است. روش بررسی وضعیت به این بستگی
  > دارد که پرونده را خودتان ثبت کرده‌اید، مشاورتان، یا فردی که اکنون به او دسترسی ندارید. …
  > #ویزای_کانادا #ATIP #GCMS
  Rules in `lib/editing/captions.js` (the project page's caption section and the calendar card).

## 12. How we learn

- Since Oct 21 2026 Hamed teaches the app directly: "🧠 از این یادداشت یاد بگیر" under his edit notes keeps
  a general rule (`learned/` on editing-data, Video Editing → Lessons → Content rules) that goes into
  every later prompt of that kind. When working on a part, copy its active rules into this file or the
  feature skill, with the date, so the written record keeps up with what the app already follows.

**Dates and tense (Oct 21 2026).** A source is often written before the change it reports ("from January 2025 the rules will change"). Every writing prompt (carousel, Telegram, story, script, article, story-page and picture-text rewrites) now carries today's date and the rule to set the tense from it (`lib/today.js`, through `lessonsBlock`). The learned rule had been filed under pictures only, because the note came from a picture's ✏️, so it never reached the text prompts: the learn job now also picks every kind of content a rule applies to (`scopes`), and old picture rules also reach the slide text.

**Explainers stay on their question, first line to last (Hamed, Oct 21 2026).** The idea "visitor visa with an invitation letter: is the letter enough?" got a script that answered in one paragraph and then walked through the rest of the official visitor-visa page (biometrics, processing times, fees). An evergreen topic rests on a whole general page; the writer must use only the parts that answer the question, write less when the page says little about it, and drop any paragraph about something else. `stayOnQuestion(topic, lang)` in `lib/prompts.js` carries this into the script (FA and EN), Telegram post, article, carousel and story prompts.

- Treat every screenshot or complaint from the team as a rule: write it here with the date and the
  team's words, and change the prompt or code in the same commit.
- Before changing a prompt, check the result on a real topic (one that triggered the feedback).
- Pictures: look at the image before pushing (render locally with Chromium where the service
  isn't available locally).
- Never put model names in commits or code comments; never commit secrets.

## 13. The app's own look (Oct 18 2026)

- Palette **B, "Deep Teal & Sand"**, chosen by the team from three samples (design canvas "Sugimoto new look"), then the main colour changed by the team to the logo's slate `#32515D` (Oct 18 2026): action slate `#32515D`, deep bar `#243B44`, light slate tint `#E2EAED`, cream `#F3E3C3`, sand ground `#F7F5F0`, borders `#E5E0D5`, ink `#14231F`. The logo's orange `#EA580C` stays in the logo and small highlights only. Tokens live in `app/globals.css` (`--orange` keeps its old name but is the teal action colour) and `C` in `app/page.jsx`.
- The real logo, never a drawn mark: `public/brand/logo-on-dark.png` (white lettering, for the teal bar), `logo-on-light.png` (dark lettering), `mark.png` / `app/icon.png` (the orange square alone, phones and browser tab). Sources: the team's Drive files Sugimoto-06 and Sugimoto-01.
- Direction agreed: shadcn/ui (MIT) components and Kaneo's (MIT) kanban as code to build on, PLANKA/Trello for ideas only; one design system for every part of the app.


## Visa results stories (Studio, Oct 21 2026)

Hamed's format for client approvals: one or two pictures per 9:16 story (the approval letter, and a
screenshot of the application timeline), the Sugimoto logo large over them, the dates circled, and
the client's lines under them: «سرکار خانم … / جناب آقای …», «⬅️ نوع ویزا», «⬅️ اقدام از», «⬅️ سن»,
«⬅️ تاریخ سابمیت ویزا», «⬅️ مدت زمان انتظار ویزا», «⬅️ تاریخ اپرووال ویزا», sometimes a last ✅ line.
- **Privacy is the rule that never bends:** the family name, UCI, application / passport / document
  numbers, address, email, phone and barcodes are always covered; only the first name stays. The
  letter's date stays and is marked. Covering is burned into the pixels before anything leaves the
  server, a person checks every box before drawing, and the uploads are never stored.
- Only the first name, visa type and dates are read from the pictures; the title (خانم / آقا), the age
  and "applied from" are typed by the team (left as «…» until then). Nothing else is invented.
- The «اطلاعات پرونده» box takes the team's own lines (timeline, visa type, age, applied from, an extra
  ✅ line); a model only sorts what they wrote into the fields (`readVisaNotes`), and what they wrote wins
  over what the pictures say. Several clients: one per story, in order.
- **Never covered** (Hamed, Oct 21 2026): «Canada» anywhere (Government of Canada / Gouvernement du
  Canada, "remain in Canada", "Citizenship Canada"), IRCC's names, the form number at the foot (IMM 0277…).
  An application number keeps its letters and first digit (W3…, VWS2…); the rest is covered.
- **Listed like topics** (Hamed, Oct 21 2026): «ساخت خبر ویزا» puts a row «خبر ویزا · <name>» in the «خبرهای ویزا» list; opened, it is a page with the story tools (pictures and boxes, text, design, make, download, calendar). Saved for the team once its stories are made.
- **One client by default:** the pictures of one upload are nearly always one client's. They open under
  one heading «خبر ویزا · <title and first name>», with the story tools inside; up to two pictures make
  one story. Another client is added by hand («مشتری دیگر»), or by the notes naming several clients.
- **Story look (Hamed, Oct 21 2026):** a letter shows only its printed part — the white page margins
  are trimmed (`trimMargins`); a line with no information is left out (never «…»); the title comes from
  the first name («زینت» → «سرکار خانم», «علی» → «جناب آقای»), and is left off when the name could be either.
- **Layout (Hamed, Oct 23 2026): the approval letter much bigger, the writing on top of it without hiding the important information.** Default `layout`: big "letter" (about 72% of the height, ~3x the old size), letter on top, text "over" the letter in its emptiest spot — never on the marked dates or the lines the reading marks to keep (decision sentence, permit type and validity, first name); falls back to under the pictures when no spot fits. Laid out in pixels on the server (`planStory` in `lib/visa-news/compose.js`); the story note and the design panel can change big / first / text / size.
- **Hand-drawn layout** (Hamed, Oct 23 2026: "a design page where I size the picture and move the text box myself"): «طراحی دستی» on the case page (`app/VisaDesigner.jsx`) shows the 9:16 story; pictures and the text box are dragged and sized by finger, text size by +/-; the result (`layout.manual[story]`, story pixels) is drawn exactly (`planStory` manual branch), kept with the case, and «خودکار» goes back to the automatic layout. The logo is still placed by the server, off dates, tables and the text.
- **Logo on every visa story** (Hamed, Nov 23 2026: "add the logo watermark to every visa news story, from our new brand kit"): the brand kit's logo (`public/brand/kit/`: gold square, white flame, green lettering on light, cream on dark) is burned on one picture of every story; there is no switch for it, on the page or through a note. A clean place first; on a letter with no clear place it is drawn big and see-through over the letter's lines (`stampLogo`), never on a date or on the story's text.
- **No small logo at the foot of the story** (Hamed, Oct 23 2026). **The text never sits on a table** (Type / Validity / Document Number): tables are found from the pixels (`inkOf`), and on a saved case the decision / permit / validity lines are read back from the covered picture (`keepLinesOf`), so the layout protects them even without the original reading.
- **The logo never sits on the dates** (Hamed, Oct 23 2026): it is burned into the picture of the story where it covers the least ink, never over a marked date; a picture with no free place gets none.
- **Notes and learning** (Oct 23 2026): a note under a picture reads it again with that note; a note under the stories changes text and look and draws again; both can teach a rule (scope `visa`).
- **The work never stops with the page** (Oct 23 2026): a case is held in the server's memory while it is read and checked; switching tab or closing the page loses nothing.
- No stickers or GIFs (Congrats…) are drawn into the story: the team adds those inside Instagram / TikTok (Hamed, Oct 21 2026).
- The waiting time is written as the team writes it («۷ ماه و ۱۶ روز»); counted from the dates only if not given.
- **Only two dates are marked** (Hamed, Oct 21 2026): the submission date and the answer date. In a
  timeline, the "Date sent" of the «Submission Confirmation» row and of the approval / decision row
  (never "Date read", never other rows); on a letter, its own date only (not validity). Decided by a
  fixed rule (`markedDates` in `lib/visa-news/scan.js`), the model's choice only when the rule finds none.
- Marks: **yellow highlighter (default, Hamed's choice)**, red circle or red underline; backgrounds: light (lilac),
  navy, Sugimoto slate. Samples Hamed sent are in the Oct 21 2026 session; more may follow.

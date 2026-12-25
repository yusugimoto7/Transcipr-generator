---
name: instagram-story
description: How the Story tile (Instagram fact stories with real source screenshots) works and the team's decisions about it. Use before changing anything in lib/story/**, app/api/story/**, the StoryPanel in app/page.jsx, or the story/story_draw/story_send jobs in lib/jobs.js, or when asked to change a story's design, text, colours, screenshots or saving.
---

# Instagram fact stories

A topic's **Story** tile makes 1–4 pages (default **1**). Each page is a short Persian fact over a **real screenshot** of the original source with the proving sentence highlighted. Server jobs `story`, `story_draw` (redraw/recolour), `story_send` in `lib/jobs.js`; saved with the topic as material `story`.

## Files
| What | Where |
|---|---|
| Writing prompt, grounding check, layout HTML/CSS, colours, drawing, Telegram | `lib/story/index.js` |
| Lexbase PDF screenshot (pdf.js + @napi-rs/canvas, no system packages) | `lib/story/pdfshot.js` |
| Web page screenshot (page HTML, scripts removed, quote marked, HCTI `selector`) | `lib/story/webshot.js` |
| Quote matching (ignores case/spaces/punctuation) | `lib/story/match.js` |
| HCTI client | `lib/story/hcti.js` |
| Save-image proxy (HCTI images only) | `app/api/story/image/route.js` |
| UI: tile, form (pages 1–4, colour swatches, notes), preview, save button | `StoryPanel`, `BgSwatches`, `saveStoryImage` in `app/page.jsx` |

## One text in two parts, in Hamed's own story voice (Hamed, Nov 25 2026)
On a Lexbase item headed «Forecast – 14,702,000 Temporary Residents in 2027» the story said «این پیش‌بینی،
آمار ورود به کانادا نیست!» and «این پیش‌بینی در ژانویه ۲۰۲۳ تهیه شده!» and never the number. Hamed:
«نوشته‌های استوری که خنده‌داره! … ببین چطور میتونیم به اون سبک نوشتاری حامد در استوری‌ها برسیم. در
استوری‌ها حالت تایتل و متن رو نداشته باشیم. یک متن در دو قسمت داشته باشیم.»
- **Form:** a page's text is ONE short text in two parts, the first above the screenshot, the second
  under it, no headline. Both parts are drawn the same way: the white rounded text boxes, one type size
  for both (`partsSize` in `lib/story/type.js`, by how much the two hold together). They are still kept
  as `headline` (top part) and `body` (bottom part) on the page, the names every saved story uses; the ✏️
  sheet and the hand designer call them «متن بالا» / «متن پایین».
- **Voice:** his own 14 stories in Drive («Story templates instagram», April–Sept 2024) were read again
  and nine of them are the writer's model (`STORY_SAMPLES_FA` in `lib/sugimoto-voice.js`). What they do:
  part 1 says what this is and gives the main fact at once (the figure as «از … به …», the decision, the
  question; often after naming the document: «یه آمار تکان‌دهنده از …», «یک ایمیل داخلی خیلی جذاب …»,
  «یه سؤال جالب از اداره مهاجرت کانادا»); part 2 says what it shows or what follows («این نشون میده …»,
  «یعنی اینکه …», «پاسخ: …»), and may end on what is not known or on an open question. A note on how to
  read a figure is one short sentence of part 2 at most; a story is never a list of what a document does
  not cover.
- **Where the words come from:** `writeStory` always writes the story (the script is no longer cut into
  it word for word: that gave pages of spoken script, not a story). With a script saved for the topic,
  the story tells the script's point with its facts and wording where it fits (the script stays the
  master text); with none it is built on the topic's brief (`lib/brief.js`, the source's main point).
- **A fact inside a picture of the page** (a table pasted into the Lexbase PDF as an image) is read into
  the item's text by `lib/newsletter/figures.js`; a page quoting it is photographed from the item's
  heading down, unmarked, which shows the table (`pdfQuoteShot(..., { plain: true })`).

## The story's text is the script (Hamed, Nov 11 2026; replaced by the section above on Nov 25 2026)
"The script is very good but the story's text is unrelated; I want exactly the script." When the topic has a script in the story's language, the story's text IS that script, word for word: `scriptPages` cuts it by rule (paragraphs joined or split at sentence ends to the number of pages asked for; each page's first sentence is its headline, the rest its body) and leaves out the spoken comment-word close (a story has no comments). No model rewrites it; a model only picks each page's `quote` / `also` from the source for the screenshot (`quotesForPages`, checked by `quoteInSource` like always). The type steps down for long pages. A story revised with a note, a provincial draw told from its own page, or a topic with no script yet is written by `writeStory` as before.

## Court stories: only that decision, with its citation (Hamed, Nov 12 2026)
Taught through "learn from this note" (rule stored Nov 12 2026) and built into the code, because a stored rule only reaches the writing prompts and the screenshot is cut by code:
- **The screenshot shows only the item the story is about.** A page of the Lexbase issue holds several court decisions; `pdfQuoteShot` gets the item (`{ title, text }`) and `itemExtent` finds where it starts (its heading) and ends on the page, and the shot never reaches into the item above or below (`within` in `pageWindow`). `SHOT_VERSION` 4.
- **Every page of a court story carries the case line with its neutral citation**, e.g. «Kuldeep Kaur v. Canada (Immigration), 2026 FC 1216» (`caseRef` / `applyCaseRef` in `lib/story/index.js`): for a Lexbase item the applicant's name and the citation are read by rule from the item's first line ("KULDEEP KAUR IMM-19440-25 2026 FC 1216"; an IMM file is against the Minister of Immigration, «Public Safety» when the text names it); for a news report the writer's case name gets the citation only when the source holds exactly one.
- **What a court story's text says (Hamed, Dec 1 2026, on «Mandamus After 952-Day Security Screening Delay»; his first note asked for the file first, his own rewrite the same day put the result first, and that rewrite is the model).** Top: the court's result («دادگاه فدرال کانادا حکم مانداموس برای متقاضی ایرانی صادر کرد و اداره مهاجرت کانادا رو ملزم کرد که ظرف ۹۰ روز نتیجه این پرونده رو مشخص کنه!»). Bottom: the file behind it, what was applied for and what went wrong («پرونده این متقاضی ایرانی بیش از ۹۵۰ روز یعنی دو سال و نیم به طول انجامیده بود و در بررسی امنیتی (Security Screening) گیر کرده بود!»). The applicant is «یک متقاضی ایرانی» (the country only when the source names it, never from a name), never «چند متقاضی», and never named: the name stands only in the case line. Durations rounded the way people say them; no legal framing («تا روز جلسه دادگاه», «هرکدوم دیرتر بود»). The `court` block in `storyPrompt` (`lib/story/index.js`).
- **Same day, third round («متقاضی اهل کدوم کشور؟! چه پرونده‌ای؟!»).** The story had the court's opinion without its order, no country and no file. Two fixes: the source text of a court topic now carries the decision's own opening (`lib/court-decision.js`), which names the applicant's country and what they applied for; and the court block, now last in the prompt and overriding the script's order, requires four answers whenever the source has them: what the court ORDERED (never only its opinion), who by country, what file (اقامت دائم، اجازه تحصیل…), what went wrong. «ایشون» is not used for the applicant.
- **The ✏️ page box** (`editStoryPage`): what is typed in the headline / body boxes is kept word for word, whatever the request under them says (he typed a headline, wrote a request about the screenshot, and got a different headline back). The request may change the words or which sentences are highlighted (`quote` / `also`, checked against the source), which takes the screenshot again; a screenshot cut the old way is also retaken on any edit. What the box cannot do (design, the citation line) is said in `story.notice`, shown under the pages.

## A story from a social post (Nov 12 2026)
A topic whose source is an X or Instagram post failed with "the quoted sentence was not found on the source page": the post's own page is a login wall. `socialPostShot` (`lib/story/webshot.js`) photographs the network's official public embed instead (X: `platform.twitter.com/embed/Tweet.html?id=…`, Instagram: `/embed/captioned/`), opened with its scripts in our own Chromium (`photographAreas` with `url` + `ready`), and marks the quoted sentences inside it in the page (`measurePost`). A quote the post does not hold (from the video's transcript, or from a page the post links to) is looked for on the pages an X post links to; failing that the post is shown unmarked: it is still the real source. An embed cuts a long post at «Show more», so a quote from its end can stay unmarked. Verified on a real X post; the Instagram embed is wired the same way but was not tried on a live post.

Nov 22 2026: an X story failed with "no screenshot could be taken: the post could not be photographed" (an IRCC answer posted by Steven Meurrens, retweeted by a followed account, with the IRCC email as its photo). The embed loaded from a test machine, so on the server it most likely timed out or held nothing. Now when the X embed gives no shot, or one without the quote marked, `xPostCard` draws the post from X's own public data (`xPostData`, the syndication endpoint: name, handle, verified tick, date, the text as X gives it, its photos) and photographs it with the quote marked. It never adds words from elsewhere: X cuts a long post's text, and the card says «… Show more» as X's own embed does. Failures of either way are logged as `[story] post embed failed:` / `[story] post card failed:`.

## When the sentence is not on the source page (Nov 16 2026)
A canada.ca story ("A work extension does not renew the entry visa") failed with "no screenshot could be
taken: the quoted sentence was not found on the source page", and then every later step said "no story
saved". The script's facts had come partly from the trusted pages added to the source text
(`supplement:<key>`), so the highlighted sentence was on one of those pages, not on the topic's own.
Now `captureShots` tries, in order: the source page with the sentences marked, the supplement pages
(up to 3) with them marked, the source page again, and last the source page itself from its headline
down with nothing marked (`webArticleShot(..., { plain: true })`, `measurePlain`). It is still a
photograph of the real source, never a drawing; a story is no longer lost for want of a highlight.

## The team chooses which pages have a screenshot (Hamed, Nov 19 2026)
«در درست کردن استوری ها به من این آپشن رو بده که انتخاب کنم در کدوم صفحه اسکرین شات بذاری و یا نذاری.
میخوام این آپشن رو داشته باشم که گاهن اسکرین شات اساسا نذارم… ادیتور استوری رو هم اضافه کن، من بتونم اندازه
تکست و اندازه اسکرین شات رو تغییر بدم و همینجور بتونم حرکت بدم هر کدام از قسمت ها رو.»
- The story form asks «اسکرین‌شات منبع روی کدوم صفحه‌ها باشه؟»: one chip per page plus «بدون اسکرین‌شات»;
  default page 1. Sent as `shots` to the `story` job and kept on the story (`story.shots`, page numbers,
  `[]` = none; `cleanShots` / `shotPages` in `lib/story/index.js`). A story saved before has no `shots`
  and keeps page 1. A revision with a note keeps the pages that have one now.
- `captureShots` photographs only those pages (different shots per page by `shot_key`, as before), clears
  the rest, and with none chosen takes nothing and never fails. `quotesForPages` checks the sentence of
  every chosen page against the source and blanks any other page's sentence the source lacks.
- Under each drawn page «📷 گذاشتن / برداشتن اسکرین‌شات» (`story_page` with `shot: true|false` →
  `setPageShot` in `lib/story-page.js`): on, that page is photographed (its sentence marked if the source
  has it, else the source page unmarked), a template's picture made; off, it is text only. That page's hand
  layout goes back to automatic (the page asks first) and only it is drawn again.
- «طراحی» (the hand designer, `app/StoryDesigner.jsx`) is under every page now, text-only pages too: move
  every part, − / + for the text of the selected part and for the screenshot, the corner handle to widen.
  A text-only page opens at the larger type the server draws it with (×1.15).

## Only the first page has a screenshot (Hamed, Nov 18 2026, later the same day) (replaced by the rule above)
«لازم نیستش که در هر استوری یک اسکرین شات داشته باشیم. همون در صفحه اول یه اسکرین شات داشته باشیم. اگر
توضیحات اضافه تر میخواستیم بدیم در استوری دوم بذاریم بدون داشتن اسکرین شات یا عکس». `captureShots` shoots
page 1 only and clears `shot_url` / `photo_url` on the pages after it; `storyPageHtml` and the templates'
`shot()` / `ph()` draw a page without `shot_url` as text only (type 15% larger in "simple"); photo templates
make a picture for page 1 only (`fillStoryPhotos`); only page 1's quote must be found in the source for a
story from the script; a screenshot request on a later page is answered in `story.notice`. This replaces the
rule below for new stories; the keys still keep page 1 off a source used before.

## A different screenshot on every page (Hamed, Nov 18 2026; replaced by the rule above)
«وقتی بیش از یک استوری درست میکنی دیگه درهر صفحه اسکرین مشابه نذار»: a two-page story from an IRCC post on
X showed the same post on both pages. Each page's shot now has a key (`shot_key`): a post's embed is one
key whatever is marked in it (it looks the same), a web page is one key per marked sentence and one
unmarked. A page takes the first source whose key no earlier page used: the source page marked, the post
(only if marked), the pages the post links to and the supplement pages marked, then unmarked the post, then
pages no other page shows, then another look at one that does. Only when nothing distinct exists does a
page fall back to another page's shot. A single-page retake (`story_page`) counts the other pages' keys too.

## No header or footer in a screenshot (Hamed, Dec 9 2026)

«اسکرینشات‌ها به هیچ وجه فوتر و هدر متن رو نیاره که معلوم باشه سورس مطلب کجاست». A Lexbase story's
screenshot showed the page's running header (ISSN, «LEXBASE Registered Trademark», copyright, volume and
issue, page number). `pdfQuoteShot` (`lib/story/pdfshot.js`) now finds the running lines (`isRunning`:
the publisher's marks near the top or bottom, or any short line in the page's top 9% / bottom 7%), keeps
the crop between them and paints anything of them inside it white. The case line under the screenshot
(citation, `caseRef`) stays: Hamed asked for it on Dec 1 2026. Stories drawn before this keep the header
until they are made again.

## One item only, never the next section (Hamed, Dec 16 2026)

«هر اسکرین شات باید فقط همون خبر رو مشمول بشه». A Lexbase story's shot of the IRCC HOCHI nail-technician
item ended with «IMMIGRATION JURISPRUDENCE (during previous 30 days) FEDERAL COURT», the section's
subtitle and half of the first court item. Cause: an item's stored text runs to where the NEXT ITEM starts
(`withFullTexts`), so it also holds the section heading between them, and the crop trusted that end.
`pdfQuoteShot` now stops at the first heading below the quote (`headingBelow`: a row mostly in capitals,
a parenthesis in small letters allowed, or a numbered capitalised name such as «1. PAVEL BELENKIN»),
whatever the stored text says, and leaves out the figure reader's added text when it looks for the item's
end. `SHOT_VERSION` 6: a page edited or made again takes its shot again.

## A web shot is never slivers (Dec 16 2026)

A story of Manitoba's Business Investor Stream page came out with a 1290×245 strip: two pieces of
40 px each, «Important Update» cut in half and the highlighted line cut through, so it read as blurry.
Cause: the cuts of a web shot avoid lines of text by moving up over them, and the lines were collected
from every text on the page, including a hidden menu off-screen at the side, so they stood at every
height and each cut climbed until the piece hit its minimum. Now (`lib/story/webshot.js`) only visible
text inside the shot's own columns counts, a piece's bottom never climbs past half the piece (it moves
down past the line instead), and the headline piece holds the whole headline, up to 45% of the shot
(`planWindow` in `lib/story/window.js`). `SHOT_VERSION` 7.

## Rules that must not be broken
- **Grounding:** every page returns a `quote` copied from the source text; the page is rejected unless `quoteInSource` finds it. A `ref` (case name) is shown only if the source text contains it. Never let a story state a fact the source does not.
- **Screenshots are photographs of the original** (PDF page or web page), never an image model's drawing.
- **Screenshots are taken only when a story is made**, never for every topic.
- Nothing is sent to Telegram automatically.

## Design decisions (from Hamed's feedback — keep them)
- Raw Instagram look: **one flat background colour**, no logo, no frames, no pill labels, no page numbers.
- Colours (`STORY_BACKGROUNDS`, mirrored in `STORY_BGS` in page.jsx): **purple `#8a3893` is the default** (taken from the team's reference story), then black, blue, red, green, white. To add a colour, change both lists.
- Font: **Vazirmatn ExtraBold (800)** for Persian, Inter for Latin — the closest public match to Instagram's bold story text. Loaded through HCTI `google_fonts: "Vazirmatn|Inter"`.
- Layout top to bottom: the first part of the text → screenshot → the second part, both in **white rounded text boxes (Instagram text-background style), never over the screenshot** (until Nov 25 2026 the top part was a plain bold headline) → optional case name (`ref`) in English. Content stays inside 260px top / 280px bottom (Instagram's own controls cover those).
- Screenshot = **the article itself, not one or two sentences** (Hamed, Nov 11 2026: "I need the full screenshot of the related news with highlights on the important sentences"). Web source: the page photographed at phone width (540 px, `webArticleShot`, our own Chromium) from its headline down, floating bars and cookie banners hidden, as tall as the story has room for (`SHOT_RATIO` 0.95 of the width); when the highlights sit too far below the headline, the shot is the headline piece (with byline and date) and the highlights' piece one above the other, a dotted band between them (`lib/story/window.js`). PDF (Lexbase): the page's full text width, the highlights a third of the way down (`pageWindow` in `pdfshot.js`). No cut goes through a line of text. Each page's `quote` plus up to two `also` sentences (other key numbers or dates near it, checked against the source like the quote) are highlighted. Without our own Chromium the old one-paragraph shot (HCTI) is the fallback. If the crop logic changes, bump `SHOT_VERSION` (3 since this change) so rewrites don't reuse old crops.
- **No masthead / site header on any story** (Oct 17 2026, Hamed: "it should not put header of the news website! It's weird"). `webQuoteShot` no longer takes a header shot and `storyPageHtml` never draws one, even for stories saved with `masthead_url`.
- **Provincial draws**: the story is written and photographed from the province's official results page when `lib/provinces.js` confirms it holds that draw. A quote that is a table line (`header: value | …`) is photographed as the table with its header row and that row highlighted (`rowShotHtml` in `lib/story/webshot.js`).
- Each page has a **✏️** button (`StoryPageSheet`, job `story_page`, `lib/story-page.js`): the team types a new headline/body, or writes an instruction and the model rewrites that page's text from the source text only. The quote and screenshot never change and no image model touches the page; only that page is drawn again.
- Under the story: **Schedule / Post right away** to the content calendar (`app/CalendarButtons.jsx`), not Telegram buttons.
- Each page in the app has a small **«⬇ ذخیره»** button: share sheet (Save Image) on phones, download elsewhere, through `/api/story/image`.

## Voice (from the team's reference stories, Drive folder "Story templates instagram")
Spoken everyday Persian (میتونه، نشون میده، ایشون), short lines, the striking number/decision first, openers like «یه آمار تکان‌دهنده», «یه سؤال جالب از اداره مهاجرت کانادا», an exclamation mark when surprising, the English term after the Persian one. Naming what the screenshot is («این رأی», «این ایمیل داخلی») is fine; «طبق منبع» and conclusions the source doesn't state are not. No CTA.

## Setup
**Drawing (Oct 23 2026):** HCTI's free plan (50 images a month) ran out and the team won't pay, so every
browser drawing (story pages, source-page photographs, visa-result stories, the draws card) now runs in
the server's own Chromium: installed in the Dockerfile, path `CHROMIUM_PATH`, driven by playwright-core
in `lib/story/hcti.js` (`hctiImage` keeps HCTI's request shape; one page at a time, the browser closes
after a quiet minute because the server has little memory; the PNG is kept with `keepImage`). HCTI is
used only when there is no Chromium and its keys are set, or with `STORY_RENDERER=hcti`.
Google Fonts are linked one family per link: a weight a family lacks (Lalezar has only 400) makes
Google refuse the whole request.
Needs `HCTI_USER_ID` and `HCTI_API_KEY` on Render (htmlcsstoimage.com; API key permissions: Images → Read, Create, Store only). Without them the tile shows "HCTI not set". Lexbase stories also need `GMAIL_USER`/`GMAIL_APP_PASSWORD` (the PDF is fetched again from Gmail).

## Checking a change locally
No HCTI locally: render the page HTML with Playwright/Chromium instead (`/opt/pw-browsers/chromium-*/chrome-linux/chrome` in cloud sessions) — `storyPageHtml(page, total, story)` + `STORY_CSS`, viewport 1080×1920, with Vazirmatn/Inter loaded from Google Fonts. Test `pdfQuoteShot` against a two-column justified PDF (reportlab makes one). Look at the image before pushing.


## Hand-drawn pages (Hamed, Oct 23 2026)
«طراحی» under each page opens `app/StoryDesigner.jsx`: the page at 9:16 in the automatic layout
(same CSS as `STORY_CSS`), measured once, then the headline, the screenshot, the body and the source
line can be dragged and sized (text size with +/-). «ساخت این طرح و دانلود» sends the positions as
`page.manual` to `story_page`, which draws only that page again and saves it; the page is then
saved to the device. «خودکار» clears `manual`. The screenshot is still the real photograph of the
source, never redrawn: only where and how big it sits changes. The same panel serves the stories
of every topic (News, Lexbase, Ideas, Studio).

**Nov 12 2026 (Hamed: "like the visa story's design: make the picture and the type bigger or smaller, and let me ask for the whole design to be done again; the automatic button does not work"):**
- The designer starts from the layout the server really draws: its type sizes come from `lib/story/type.js` (`headlineSize` / `bodySize`, shared with `storyPageHtml`) and its CSS mirrors `STORY_CSS`. It had its own old copy of both and opened on text several sizes too big once pages carried the whole script.
- − / + for the picture as well as the type; «مرتب کن» stacks the parts again, centred, inside the free area (`SAFE_TOP` 260 / `SAFE_BOTTOM` 1640, drawn as dashed guides); a warning shows when a part sits under Instagram's buttons.
- «طراحی خودکار از اول» drops the hand layout: shown at once and drawn by the server (`manual: null`). It used to wait for the picture to load a second time, which never happens, and left the designer dead.
- A design request in words («طراحی دوباره با این درخواست»): `story_page` with `design` + the shown `layout` + each part's measured height (`sizes`) → `designStoryPage` in `lib/story-page.js`. A model answers only in intents (order of parts, a scale per part, the gap, a background); `layoutFrom` works the positions out by rule so nothing leaves the free area, saves them as the page's `manual` and draws. The designer then shows that layout for more hand changes. Words are never changed here (that is the ✏️ box); what cannot be done is said in `story.notice`.

## Templates (Hamed, Oct 23 2026)
Ten home-made "trending" looks were built first and **rejected** ("I only like the simple one; use
ready-made templates"). From a gallery of 27 ready-made Canva/Freepik story designs Hamed **kept 15
Canva ones: gallery numbers 2-12 and 16-19**, now `c2`…`c19` in `lib/story/templates.js` (redrawn in
HTML with Persian text; labels such as «خبر فوری» / «آپدیت» switch to «نکته مهم» / «نکته» on
explainers via `story.evergreen`). `simple` stays the default. The picker (`StoryTemplatePicker`) shows
`public/story-templates/<key>.jpg`; changing the template later (`story_draw` with `template`) keeps the text.
- **Photos (Hamed: "where a template has a photo, the AI makes it from the news, and it must be
  changeable")**: templates with `photo` (shape portrait/landscape/square, `look` photo/bw/illustration)
  get one AI picture per page (`lib/story/photo.js`, `fillStoryPhotos` in the story job, stage
  "photos"). Under each page: «🖼 عکس جدید» (optional note → job `story_photo`) and «⬆ آپلود عکس»
  (device picture → `/api/story/upload`, re-encoded with sharp, kept like the AI ones → `story_photo`
  with `url`). Only that page is drawn again.
- The photo is **illustration only**: no text, numbers, documents, screens, flags or seals (it must never
  look like evidence); people at most in the background, never a hijab or head covering, never a real
  person; learned `design` rules apply. **The source screenshot stays on every page of every template**:
  it is the proof, shown whole.
- A hand-drawn page (`page.manual`) is drawn in the simple style whatever the template.
- To add a template: a function in `T`, an entry in `STORY_TEMPLATES` (with `photo`/`look` if it has a
  picture), and a 216×384 preview jpg rendered from a sample page (stand-in photo blurred).
- **Backgrounds (Oct 26 2026):** ten preset colours (purple default, black, navy, blue, teal, green, red, orange, yellow, white) plus a colour wheel for any other, under the simple template. The chosen background travels as the preset's name or a `#rrggbb` (`cleanBg` keeps only those); `storyColours` in `lib/story/colours.js` is the one table for the server drawing, the hand designer and the swatches, and for a picked colour the text and box colours follow its brightness (white text on dark, black on light).

Nov 22 2026, later: Hamed does not want the person's post as the screenshot at all («پست اون فرد برای ما ارزشی نداره. ما اصل اون خبر رو لازم داریم که اگر اسکرین شاتی هست از همون اسکرین شات استفاده بشه»). When an X or Instagram post shares a picture of a document, that picture is the story's screenshot (`postPhotoShot`, `lib/story/post-photo.js`): the post's photos are read by OCR, one with 120+ characters of text counts as a document, and the quoted sentences are marked on it as one yellow bar per line. A photo with little text (a face, a logo) is skipped. The order is now: the source page, the shared document (marked, else plain), the pages the post links to and the supplement pages, and only then the post (embed, else `xPostCard`). Instagram pictures need the creator to be followed (Meta's API gives `image_url`); for others only the post is available.

Nov 22 2026, memory: making a story restarted the server (512 MB) because OCR (added the same day for shared documents) stayed in memory beside Chromium. Now OCR is its own short process, the browser is the headless shell, and both go through `lib/heavy.js` one at a time (CLAUDE.md, "Memory: one heavy thing at a time"). An X post is drawn by `xPostCard` first; the embed (the network's whole script) is only for Instagram or when X's data gives nothing.

Nov 22 2026: **no call to action on a story, ever, unless Hamed asks for one** («CTA رو حذف کن برای همیشه از روی استوریها مگر اینکه بهت بگم»). A story made from the script drops every sentence that asks for a comment or a word, promises to send a link, or points to DM, the bio link or a consultation (`CTA_RE` in `lib/script-split.js`; it only looked for «کامنت» and «کلمهٔ «اداره» رو این پایین بنویسید، لینکش رو براتون می‌فرستیم» got through). A story written from the news is told the same in its prompt; only the editor's own note can ask for one.

## Court screenshots from the decision itself (Hamed, Dec 10 2026)

«در اسکرین شات هایی که برای کورت ها در لکسپیس بیاری باید بری این متن رو توی متن اصلی دادگاه فدرال پیدا کنی … از همان پاراگرافی که اونجا اومده یا پاراگراف هایی که اونجا اومده اسکرین شات بگیری و یه دونه بذاری در حد اینکه بیشتر از مثلا 10 تا 15 خط نشه.» A Naghavi (2026 FC 1370) story showed the end of that decision and the start of the next item (Yang Li, 2026 FC 1432) from the newsletter page.

- A Lexbase court item's screenshot comes from the decision on the court's own site: `decisionUrl` (`lib/court-decision.js`, the same A2AJ / court lookup as the decision's opening) gives the page, `decisionQuoteShot` (`lib/story/decision-shot.js`) reads its frame page (`?iframe=true`, the decision text alone), finds the story's quote (paragraph numbers left out of matching, marks on whole words), highlights it and photographs only the paragraph(s) the quote stands in, at most 15 lines, cut between lines. Never CanLII (it refuses servers).
- When the court's page does not carry the quote (the newsletter paraphrased, or the decision is not published yet), the newsletter's PDF is used, but only the quote's own paragraph, at most 15 lines (`pdfQuoteShot` with `paragraph: true`, `paragraphOf` in `lib/story/pdfshot.js`: rows joined while the gap is an ordinary line gap).
- One screenshot per page, as before. `SHOT_VERSION` 5, so older shots are not reused.

- **Quick story from the list (Hamed, Dec 24 2026):** a phone icon on every topic card in every list starts the `story` job with his defaults: 1 page, `simple`, screenshot on page 1, background the brand kit's dark green `#0b3d36` (`STORY_QUICK_BG` in `app/page.jsx`, sent as a hex like the colour wheel's). A topic that already has a story asks once before it is replaced. The form on the topic page keeps purple as its own default.

- **Boxed lines never overlap (Hamed, Dec 24 2026: «نوشته‌های فارسی کامل دیده نمیشن، انگار تو هم رفتن»):** each line of the boxed text is its own box, so the line height must be taller than a line's box. `.body` is `line-height:1.72` with the box padding in em (`.2em .55em`) in `lib/story/css.js`, and the same in `app/StoryDesigner.jsx`; at 1.5 with 12 px padding every box covered the bottom of the line above. Measured: 46 px type, 74 px boxes on 79 px lines.

- **The government page is photographed first (Hamed, Dec 25 2026: «Source of this news from ircc website»):** when `lib/official-source.js` found the government page that states a card's news (`official:<key>`), it is the first page a story tries to photograph, before the card's own source; it is also first in the source text, so the quotes are usually its sentences.

// Carousel posts from a topic: the slide texts are written by the Content
// Wizard's carousel prompt (same brand rules and format the team already
// uses there), each slide is drawn by the image model, the images are kept in
// the WordPress media library, and the set can be sent to Telegram.
//
// Grounding: slide text comes only from the topic's source text, like the
// scripts. The image prompt hands the model the finished slide text and tells
// it to render exactly that, nothing more — the picture must not add a fact.

import { carouselSlidesFromScript, SLIDE_CHARS } from "./script-split.js";
import OpenAI, { toFile } from "openai";
import { cleanText } from "./clean-text.js";
import { brightness, logoFor } from "./brandLogo.js";
import { lessonsBlock } from "./learning.js";
import { briefBlock } from "./brief.js";
import { normalSlideText } from "./slide-text.js";
import { carouselVoiceBlock } from "./sugimoto-voice.js";
import { englishBlock, englishPicturePrompt } from "./lang.js";
import { TEMPLATES, templateOf } from "./carousel-templates.js";
import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import { carouselPrompt, parseCarousel } from "./wizardPrompts.js";
import { TERM_RULE, stayOnQuestion } from "./prompts.js";
import { glossaryBlock } from "./glossary.js";
import { generateText } from "./wizardOpenai.js";
import { BRAND_CONTEXT } from "./brandContext.js";
import { openaiScript } from "./openai.js";
import { tenseRule } from "./today.js";
import { sourceTextFor } from "./grounding.js";
import { uploadMedia, wordpressEnabled } from "./wordpress.js";
import { tgCall } from "./telegram.js";

const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
// 4:5 portrait, Instagram's tallest feed format. gpt-image-2 takes any size
// whose edges are multiples of 16.
const IMAGE_SIZE = process.env.CAROUSEL_IMAGE_SIZE || "1088x1360";
// medium is about 5 cents a slide; high about 20 and noticeably slower.
const IMAGE_QUALITY = process.env.CAROUSEL_IMAGE_QUALITY || "medium";
const IMAGE_PARALLEL = 3;

export { TEMPLATES, templateOf };
export const MIN_SLIDES = 3;
export const MAX_SLIDES = 10; // a Telegram album holds at most 10 photos

let client = null;
function openai() {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  if (!client) client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return client;
}

function publicBase() {
  return (process.env.PUBLIC_BASE_URL || "https://sugimoto-topic-engine.onrender.com").replace(/\/+$/, "");
}

export { sourceTextFor };

// The model is asked for "===SLIDE 1===" markers, but writing in Persian it
// sometimes uses Persian digits, extra spaces or markdown around them, or the
// Persian word for slide. Normalise all of that before parsing.
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
function normaliseMarkers(raw) {
  return String(raw || "")
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/[*_#>\s]*={2,}\s*(?:slide|اسلاید)\s*([0-9۰-۹٠-٩]+)\s*={2,}[*_]*/gi, (_, n) => {
      const d = String(n)
        .replace(/[۰-۹]/g, (c) => String(FA_DIGITS.indexOf(c)))
        .replace(/[٠-٩]/g, (c) => String(AR_DIGITS.indexOf(c)));
      return `\n===SLIDE ${Number(d)}===\n`;
    })
    .replace(/[*_#>\s]*={2,}\s*(?:caption|کپشن)\s*={2,}[*_]*/gi, "\n===CAPTION===\n");
}

// At most three hashtags on a caption (Hamed, Oct 21 2026): the first three are kept where they
// stand, the rest removed, whatever the model or the brand context asked for.
export function capHashtags(caption, max = 3) {
  let seen = 0;
  return String(caption || "")
    .replace(/(^|\s)#[\p{L}\p{N}_\u200c]+/gu, (m) => (++seen <= max ? m : ""))
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseSlides(raw, n) {
  const parsed = parseCarousel(normaliseMarkers(raw));
  const slides = (parsed.slides || [])
    .filter((s) => s && String(s.content || "").trim())
    .slice(0, n)
    // a slide written as one line gets its heading on a line of its own; markdown bold is drawn as
    // literal asterisks on the picture («۳۱ دسامبر ۲۰۲۶**»), so it goes
    .map((s, i) => ({ num: i + 1, content: normalSlideText(String(s.content).replace(/\*\*|__/g, "").trim()) }));
  return { slides: roomySlides(slides), caption: capHashtags(parsed.caption || "") };
}

// A middle slide with more than a phone can read is cut, by rule, into more slides under the same
// heading (Hamed, Dec 25 2026: «انقدر ریز؟!», three slides asked for and slide 2 held twelve bullets
// in tiny type). No word is dropped or rewritten; the cover and the last slide stay as written.
export function roomySlides(slides, max = MAX_SLIDES) {
  if (slides.length < 3) return slides;
  const first = slides[0], last = slides[slides.length - 1];
  const middle = slides.slice(1, -1);
  const room = Math.max(0, max - slides.length);
  const overs = middle.map((s) => Math.max(0, Math.ceil(String(s.content).length / SLIDE_CHARS) - 1));
  const want = overs.reduce((a, b) => a + b, 0);
  if (!want || !room) return slides;
  const out = [first];
  middle.forEach((s, i) => {
    const extra = Math.round((overs[i] * Math.min(room, want)) / want);
    out.push(...splitSlide(String(s.content), extra + 1));
  });
  out.push(last);
  return out.slice(0, max).map((s, i) => ({ ...s, num: i + 1 }));
}

function splitSlide(content, parts) {
  if (parts <= 1) return [{ content }];
  const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
  const heading = lines.length > 1 && lines[0].length <= 90 ? lines.shift() : "";
  // the pieces to share out: the lines, or a single long line's sentences
  let units = lines;
  if (units.length < parts) units = lines.flatMap((l) => l.split(/(?<=[.!?؟。])\s+/).filter(Boolean));
  if (units.length < 2) return [{ content }];
  parts = Math.min(parts, units.length);
  const total = units.reduce((a, u) => a + u.length, 0);
  const groups = [];
  let cur = [], len = 0;
  for (const u of units) {
    const left = parts - groups.length;
    if (cur.length && left > 1 && len + u.length / 2 > total * (groups.length + 1) / parts) groups.push(cur), (cur = []);
    cur.push(u), (len += u.length);
  }
  if (cur.length) groups.push(cur);
  const joinOf = units === lines ? "\n" : " ";
  return groups.map((g) => ({ content: [heading, g.join(joinOf)].filter(Boolean).join("\n") }));
}

const NEWS_RULES = `

THIS CAROUSEL REPORTS NEWS — these rules OVERRIDE the structure above where they conflict:
- The hook on slide 1 is the news itself: the concrete fact, number, decision or date, stated plainly and specifically (e.g. «کانادا ویزای ۲۳۰ مقام ارشد رژیم ایران را لغو کرد» or «انتظار گواهی شهروندی به ۲۵ ماه رسید»). The fact is what makes people stop.
- Do NOT address the reader. Never write «برای شما چه معنی دارد؟», «این برای من چه معنایی داره؟», «آیا شما هم…», «اگر شما…», «باید بدانید», «ذخیره کنید», or any sentence whose subject is the reader. No questions as hooks.
- Slides 2 to the second-last report what happened: what was decided, by whom, when, which numbers, who it covers. Every slide states facts from the source text. No advice, no "next steps", no interpretation of what it means for anyone, no "analysis" section.
- COMPLETENESS: the carousel must carry EVERY concrete fact in the source text — each number, each date, each named body or person, and any stated scope or exception. With few slides, never leave a fact out: a cover subtitle line under the headline, facts on the last slide before the consultation line, and what still does not fit is moved onto extra slides by the app, so no slide is crammed. A slide that says less than the source is a failure.
- ACCURACY OF NAMES: name people, offices and bodies exactly as the source does, with their exact role; never promote or invent a title (an assistant director is not a minister; a division is not a ministry). If the source gives no name or role, say «مقام‌های اداره مهاجرت کانادا».
- Each slide's text is one coherent unit: either a short paragraph of 2-4 sentences, or a heading plus bullet points where every bullet is a complete statement on its own. Never one sentence broken into fragments.
- No comparison table unless the source text itself compares things.
- The last slide: a short factual closing line, then the consultation line exactly as given above. Nothing else — no «این پست را ذخیره کن», no comment prompts.
- The caption is a short news report in the brand's own voice: the fact first, then the details, each as a 🔹 point. No «این پست رو برای … بفرست», no financial tip unless the news is about money, no closing question. Only the consultation line may invite contact.
- Never refer to a "source", "report" or "document" — state the facts directly.
- The caption carries at most 3 hashtags.
${TERM_RULE}`;

// The shape that earns the swipe (after the instagram-agent-skill carousel rules, Oct 24 2026). The
// team's completeness rule wins over the word target: a fact is never dropped to save words.
function carouselShape(n, lang) {
  const en = lang === "en";
  return `

CAROUSEL SHAPE (apply within the rules above; completeness always wins):
- Slide 1, the cover: the headline is at most ${en ? "6 words" : "8 Persian words"}, big and specific (the fact itself), with at most one short line under it. It is what makes people swipe.
- Every other slide is readable on a phone in a few seconds: aim for about ${en ? "25 words" : "35 words"} and never more than ${en ? "45" : "55"}. When the source has more facts than fit, never leave a fact out: the app moves what does not fit onto extra slides, so do not cram one slide.${n >= 6 ? `
- Slide ${n - 1} is the RECAP: the most important facts of the whole carousel as a short list that makes sense on its own, with no other slide needed. People screenshot and send this slide. Slide ${n} stays the closing line and the consultation line.` : ""}`;
}

const FORMAT_REMINDER = `

FORMAT REMINDER (required): answer with the slides only, each starting on its own line with the marker exactly as ===SLIDE 1===, ===SLIDE 2===, … using Latin digits, then ===CAPTION=== followed by the caption. No other text, no markdown around the markers.`;

export async function writeSlides(topic, count, notes, sourceText, { returnRaw = false, previous = null, lang = "fa", kind = "news", voice = "hamed", script = "", brief = null } = {}) {
  const n = Math.max(MIN_SLIDES, Math.min(MAX_SLIDES, Number(count) || 7));
  let prompt = carouselPrompt(
    // An English carousel gets the English consultation line, not the Persian one translated.
    { ...topic, title: topic.title_fa || topic.title_en, slideCount: n, format: "carousel", ...(lang === "en" ? { language: "english" } : {}) },
    sourceText
  );
  // A revision: the model sees the version the editor reviewed, so the notes
  // change that version instead of producing an unrelated new one.
  if (previous && (previous.slides || []).length) {
    const prev = previous.slides.map((s) => `===SLIDE ${s.num}===\n${s.content}`).join("\n") + (previous.caption ? `\n===CAPTION===\n${previous.caption}` : "");
    prompt += `\n\nPREVIOUS VERSION of this carousel, which the editor reviewed. Revise it according to the editor's notes below; keep what the notes do not ask to change:\n${prev}`;
  }
  if (notes) {
    prompt += `\n\nEditor's notes for THIS carousel (follow them, as long as they do not require any fact that is not in the source text):\n${notes}`;
  }
  // what the piece is about (lib/brief.js), when no script carries it already
  if (!String(script || "").trim()) prompt += briefBlock(brief, lang === "en" ? "en" : "fa");
  // The carousel prompt is written for advice posts ("what does this mean for
  // you?"). A news topic is reported, not sold: the hook is the fact itself.
  prompt += await lessonsBlock("carousel");
  if (topic.evergreen) {
    prompt += `\n\nThis carousel answers a standing question, not news. The audience's question: «${topic.question || topic.title_fa}». Every rule, number and document comes from the source text (the official IRCC page) and nothing else. The caption carries at most 3 hashtags.\n${stayOnQuestion(topic, "en")}${TERM_RULE}`;
  } else {
    prompt += NEWS_RULES;
  }
  // The kind and voice the team chose (Hamed carousel or news; Hamed, team): last, so they win.
  prompt += carouselShape(n, lang);
  prompt += carouselVoiceBlock(kind, voice, lang);
  prompt += await glossaryBlock(lang === "en" ? "en" : "fa");
  if (lang === "en") prompt += englishBlock("carousel");
  // The carousel is the script on slides (Hamed, Nov 11 2026: "carousels must be based on the script
  // that was written, not a different AI with different concepts"): same angle, opening, order and
  // close, reshaped for swiping; the source text stays the only place facts come from.
  const fromScript = String(script || "").trim();
  // Word for word (Hamed, Nov 11 2026: "the carousel's words must be exactly the script's; I like how the
  // script reads, the carousels came out in another tone"): the slides are the script cut by rule, no
  // model in between, and the last slide is the fixed consultation with Hamed (lib/script-split.js).
  if (fromScript && !previous && !returnRaw) {
    const exact = carouselSlidesFromScript(fromScript, n, { min: MIN_SLIDES, max: MAX_SLIDES, lang });
    if (exact && exact.slides.length >= 2) return exact;
  }
  if (fromScript && !previous) {
    prompt += `\n\nTHE SCRIPT ALREADY WRITTEN FOR THIS TOPIC (the team chose it; the carousel is its slide version):\n\"\"\"\n${fromScript.slice(0, 8000)}\n\"\"\"\nBuild the carousel FROM THIS SCRIPT: the cover carries the script's hook, the slides follow the script's points in the script's order, with its angle, examples and conclusion, in its tone; the closing slide matches how the script ends (without its spoken comment word). Do not invent a different concept, angle or structure. Reshape the spoken lines into short slide text and leave out filler meant for speaking. Every fact must still be in the source text above; if the script says something the source text does not hold, leave it out.`;
  }
  // A second try with an explicit format reminder (the model occasionally
  // drifts from the markers), then once on the app's script model, which
  // also covers the Wizard's model declining a topic (it has refused
  // politically sensitive ones). Each try costs a cent or two.
  // with a script, the model that wrote it writes the slides first
  const tries = [
    ...(fromScript ? [() => openaiScript(BRAND_CONTEXT + "\n\n" + prompt + FORMAT_REMINDER, { maxOutputTokens: 16000 })] : []),
    () => generateText(prompt, 4000),
    () => generateText(prompt + FORMAT_REMINDER, 4000),
    () => openaiScript(BRAND_CONTEXT + "\n\n" + prompt + FORMAT_REMINDER),
  ];
  const raws = [];
  for (const attempt of tries) {
    let raw = "";
    try {
      raw = await attempt();
    } catch (e) {
      raws.push("[error] " + String(e?.message || e));
      continue;
    }
    raws.push(raw);
    const out = parseSlides(raw, n);
    if (out.slides.length >= MIN_SLIDES) {
      // The last pass before anyone sees it (lib/clean-text.js).
      for (const sl of out.slides) sl.content = cleanText(sl.content, { lang });
      out.caption = cleanText(out.caption, { lang });
      return returnRaw ? { ...out, raw } : out;
    }
  }
  const last = String(raws[raws.length - 1] || "").replace(/\s+/g, " ").trim();
  throw new Error(
    "the slide texts could not be written — the model answered: " + (last ? `"${last.slice(0, 220)}${last.length > 220 ? "…" : ""}"` : "(nothing)")
  );
}

// The brand's own published carousels, given to the image model as style
// references (public/brand/carousel-style), and the logo that is placed on
// every slide afterwards (public/brand/logo-on-light.png / logo-on-dark.png). The logo is
// composited, not drawn: an image model cannot be trusted to reproduce it.
const BRAND_DIR = path.join(process.cwd(), "public", "brand");
const refsCache = new Map(); // folder under public/brand -> files
async function styleRefs(folder = "carousel-style") {
  if (refsCache.has(folder)) return refsCache.get(folder);
  let files = [];
  try {
    const dir = path.join(BRAND_DIR, folder);
    const names = (await fs.readdir(dir)).filter((n) => /\.(jpe?g|png|webp)$/i.test(n)).sort().slice(0, 4);
    files = await Promise.all(
      names.map(async (n) => toFile(await fs.readFile(path.join(dir, n)), n, { type: /png$/i.test(n) ? "image/png" : "image/jpeg" }))
    );
  } catch (_) {
    files = [];
  }
  refsCache.set(folder, files);
  return files;
}

// Each slide gets a different kind of picture, so a set is not four photos of
// people (the team's feedback). Slides are drawn separately and in parallel,
// so the variety is assigned here rather than left to the model.
const VISUALS = [
  "a striking conceptual scene WITHOUT people that captures the subject — e.g. a passport and boarding pass on a desk, a Canadian landmark at golden hour, a stamped document, a suitcase by a window, a map with a route — photographic and cinematic",
  "a clean 3D illustration of objects related to the text (documents, folders, a calendar, a checklist, a stamp, a graduation cap, a briefcase…), soft studio lighting, no people",
  "an elegant flat-lay or close-up of real objects tied to the subject (papers, a pen, a laptop screen, coins, keys, a passport), seen from above, no people",
  "a simple infographic-style visual: icons, arrows, a small timeline or comparison drawn with shapes, no photo and no people",
  "a city or landscape view of Canada or Europe that fits the subject (skyline, campus building, airport, street), no close-up of people",
];

// The editor's slides from the page, made safe to store: a heading and a body per slide, joined
// into the one `content` text every other step (drawing, ✏️, the calendar) reads.
export function cleanSlides(input) {
  return (Array.isArray(input) ? input : [])
    .slice(0, MAX_SLIDES)
    .map((x, i) => {
      const title = String((x && x.title) || "").trim().slice(0, 200);
      const body = String((x && x.body) || "").trim().slice(0, 1500);
      const content = x && x.content && !title && !body ? String(x.content).trim().slice(0, 1700) : [title, body].filter(Boolean).join("\n");
      return { num: i + 1, content };
    })
    .filter((x) => x.content);
}

function imagePrompt(slide, total, notes, withRefs, template = TEMPLATES[0]) {
  const bulletCard = template.id === 1 ? "one rounded white info card with a circular pale-teal icon on the left" : "one separate item drawn in this template's style";
  const visual = VISUALS[(slide.num - 1) % VISUALS.length];
  const role =
    slide.num === 1
      ? "This is the COVER slide: a very large bold headline; the picture as the template places it. NO label, pill, tag or kicker box on the cover, even where the template's style has one: the cover text has no label. The headline is ONE block read as one sentence, every word in its place, all in the same large size. Never set a word or two of it apart in a smaller box or another size (a cover showed «نبود», the headline's first word, small in a cream pill above the rest, and the sentence could not be read). One key phrase may be highlighted with a colour behind it, at the same size and in its place in the sentence. A short line under the headline, if the text has one, is a plain subtitle in a smaller size."
      : slide.num === total
        ? "This is the LAST slide: a clear takeaway, with the call-to-action lines in their own rounded cards."
        : `This is a content slide: a short bold heading, then the text. If the text is a list of bullet points, each bullet is ${bulletCard} — a card always holds one COMPLETE bullet, never a fragment of one, and never split a single sentence across several cards. If the text is a paragraph, render it as one readable paragraph in a single card (or on the open background), not as separate boxes. A clean table only if the text is tabular.`;
  // No page number is drawn (Hamed, Dec 2 2026: «شماره صفحه رو همیشه از روی کروسل بردار»): the first
  // line no longer says "slide 2 of 4", which the model liked to print, and the style line forbids it.
  return `Design one slide of an Instagram carousel (4:5 portrait) for Sugimoto Visa, a licensed Persian-language immigration consultancy for Canada and Europe.

TEXT TO RENDER — Persian (Farsi), right-to-left. Render it EXACTLY as given, every word spelled correctly with correct Persian letter joining; nothing added, removed or translated. Keep English words, numbers and emojis exactly as written. Long text may be laid out across several cards, but every word must appear.
PERSIAN TYPOGRAPHY: lines are right-aligned; a word may be stretched with kashida where a line needs it, as Persian designers do. Every line of the headline is the same font size, and the body is one smaller size throughout; fit long text by making the whole block smaller, never by changing size line by line. Text to render:
"""
${slide.content}
"""

${role}
PICTURE ON THIS SLIDE: ${visual}.
PEOPLE: avoid them; at most a person seen from behind or at a distance, never the focus of the slide. NEVER show anyone wearing a hijab, headscarf or any head covering.
${withRefs ? (template.id === 1 ? "VISUAL STYLE: match the attached reference posts — they are this brand's own carousels. Use them for STYLE ONLY (layout language, colours, typography, cards); never copy their text, subjects, people, logos or university names.\n" : "VISUAL STYLE: match the attached reference slides — the template the team chose for this carousel. Copy their layout, colours, textures, typography weight and decorative elements, mirrored for right-to-left Persian. Use them for STYLE ONLY: never copy their English text, brand names, handles, websites, dates or people.\n") : ""}Style (template "${template.name}"): ${template.style}. Generous spacing, strong hierarchy, the same look on every slide of the set. NO slide number, page counter or progress dots anywhere on the slide: never "${slide.num}/${total}", "${slide.num}" in a corner, or anything like it, even where the reference slides show one. Never recognisable public figures; no government or university logos.
KEEP THE BOTTOM-CENTRE STRIP (the bottom 10% of the image) COMPLETELY EMPTY AND PLAIN — the company logo is placed there afterwards. Do not draw any logo, wordmark or brand name anywhere.
Do not add any words, numbers, dates or claims that are not in the text above.${notes ? `\n\nEditor's design notes: ${notes}` : ""}`;
}

// The logo centred at the bottom, with no plate: dark letters where the picture is light there,
// white letters where it is dark (lib/brandLogo.js).
async function addLogo(buffer) {
  try {
    const img = sharp(buffer);
    const { width, height } = await img.metadata();
    const logoW = Math.round(width * 0.3);
    const logoH = Math.round((logoW * 122) / 720);
    const left = Math.round((width - logoW) / 2);
    const top = height - logoH - Math.round(height * 0.035);
    const file = await logoFor(await brightness(buffer, { left, top, width: logoW, height: logoH }));
    const logo = await sharp(file).resize({ width: logoW }).png().toBuffer();
    return await img.composite([{ input: logo, left, top }]).jpeg({ quality: 90 }).toBuffer();
  } catch (e) {
    console.log("[carousel] logo not added:", String(e?.message || e).slice(0, 160));
    return buffer;
  }
}

const COMMON = { model: IMAGE_MODEL, size: IMAGE_SIZE, quality: IMAGE_QUALITY, output_format: "jpeg", output_compression: 90, n: 1 };

// Any picture in the brand's carousel style, logo added: `prompt(withRefs)`
// gives the prompt with or without the style references attached.
export async function drawBrandImage(prompt, { refs: folder = "carousel-style" } = {}) {
  const refs = folder ? await styleRefs(folder) : [];
  let res;
  if (refs.length) {
    try {
      res = await openai().images.edit({ ...COMMON, image: refs, prompt: prompt(true) });
    } catch (e) {
      // References are a nicety; a picture without them beats no picture.
      console.log("[carousel] reference edit failed, drawing without:", String(e?.message || e).slice(0, 160));
    }
  }
  if (!res) res = await openai().images.generate({ ...COMMON, prompt: prompt(false) });
  const b64 = res.data && res.data[0] && res.data[0].b64_json;
  if (!b64) throw new Error("the image model returned no image");
  return addLogo(Buffer.from(b64, "base64"));
}

async function drawSlide(slide, total, notes, templateId, lang = "fa") {
  const taught = await lessonsBlock("design");
  const template = templateOf(templateId);
  const words = lang === "en" ? englishPicturePrompt : (p) => p;
  return drawBrandImage((withRefs) => words(imagePrompt(slide, total, notes, withRefs, template)) + taught, { refs: template.refs });
}

// In-memory fallback for when WordPress cannot take the upload. Lost on
// restart; the WordPress copy is the one that lasts.
const memory = globalThis.__sugimotoImages || (globalThis.__sugimotoImages = new Map());
export function memoryImage(id) {
  return memory.get(id) || null;
}

export async function keepImage(buffer, name) {
  if (wordpressEnabled()) {
    try {
      return { url: (await uploadMedia(buffer, name + ".jpg", "image/jpeg")).url, kept: "wordpress" };
    } catch (e) {
      console.log("[carousel] WordPress upload failed:", String(e?.message || e).slice(0, 200));
    }
  }
  const id = globalThis.crypto.randomUUID();
  memory.set(id, buffer);
  // the fallback store is the server's own memory: the oldest pictures go once it holds 48 MB
  // (it had no limit, and every picture WordPress refused stayed until the next restart)
  let held = 0;
  for (const b of memory.values()) held += b.length;
  for (const k of memory.keys()) {
    if (held <= 48 * 1024 * 1024 || k === id) break;
    held -= memory.get(k).length;
    memory.delete(k);
  }
  return { url: `${publicBase()}/api/carousel/img/${id}`, kept: "memory" };
}

function slug(topic) {
  const base = String(topic.title_en || "topic")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `sugimoto-carousel-${base || "topic"}-${Date.now().toString(36)}`;
}

// Draws every slide that has no image yet (all of them for a new carousel),
// a few at a time. `onSlide` reports progress as each one is done.
export async function drawSlides(topic, slides, notes, onSlide = () => {}, templateId = 1, lang = "fa") {
  const name = slug(topic);
  const todo = slides.filter((s) => !s.image_url);
  let next = 0;
  const errors = [];
  const worker = async () => {
    while (next < todo.length) {
      const s = todo[next++];
      try {
        const kept = await keepImage(await drawSlide(s, slides.length, notes, templateId, lang), `${name}-${s.num}`);
        s.image_url = kept.url;
        s.kept = kept.kept;
        s.error = "";
      } catch (e) {
        s.error = String(e?.message || e).slice(0, 200);
        errors.push(s.error);
      }
      onSlide(s);
    }
  };
  await Promise.all(Array.from({ length: IMAGE_PARALLEL }, worker));
  if (errors.length === todo.length && todo.length) throw new Error("no image could be drawn: " + errors[0]);
  return slides;
}

export async function redrawSlide(topic, slides, num, notes, templateId = 1, lang = "fa") {
  const s = slides.find((x) => x.num === Number(num));
  if (!s) throw new Error("no such slide");
  const kept = await keepImage(await drawSlide(s, slides.length, notes, templateId, lang), `${slug(topic)}-${s.num}`);
  s.image_url = kept.url;
  s.kept = kept.kept;
  s.error = "";
  return slides;
}

// The bytes of a picture this app made: from memory, or from WordPress.
export async function imageBytes(url) {
  const m = String(url || "").match(/\/api\/carousel\/img\/([0-9a-f-]{36})$/);
  if (m) {
    const b = memoryImage(m[1]);
    if (b) return b;
    throw new Error("this picture was lost in a server restart; draw it again first");
  }
  if (!/^https:\/\//.test(String(url || ""))) throw new Error("this picture has no link to edit");
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`the picture could not be read (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

function editPrompt(instruction, text, rewritten = false) {
  return `Edit this Instagram post image (4:5 portrait) for Sugimoto Visa. Change ONLY what the editor asks below; keep everything else exactly as it is — layout, colours, typography, the picture, and every word of the Persian text — unless the request is about that part.

EDITOR'S REQUEST:
"""
${instruction}
"""
${rewritten ? `\nThe Persian text on the image must now read exactly this (the request's change to the words is already made here; every word spelled correctly with correct letter joining, nothing else changed):\n"""\n${text}\n"""\n` : text ? `\nThe Persian text on the image is (keep it exactly, every word spelled correctly with correct letter joining, unless the request changes it):\n"""\n${text}\n"""\n` : ""}
Never add words, numbers, dates or claims beyond what is on the image now or in the request. NEVER show anyone wearing a hijab, headscarf or any head covering; people at most in the background. Keep the bottom-centre strip (the bottom 10% of the image) plain and empty — the company logo is placed there afterwards. Do not draw any logo or brand name. If the image shows a slide number or page counter in a corner (such as "2/5"), remove it and leave that spot as plain background.`;
}

// An image model only copies words; it cannot tell that "will come into force in January 2025" is
// wrong in October 2026, or rephrase a sentence well. So a request about the words goes to a text
// model first, with today's date, and the image model is handed the finished text to draw.
async function rewriteOnPicture(text, ask, lang = "fa") {
  const prompt = `This is the ${lang === "en" ? "English" : "Persian"} text on one Instagram picture of Sugimoto Visa, a Persian immigration brand, and an editor's request for the picture.

TEXT ON THE PICTURE:
"""
${text}
"""

EDITOR'S REQUEST:
"""
${ask}
"""
${tenseRule("en")}

If the request is about the words (wording, tense, a phrase, a sentence to change), return the whole text as it should now read, changing only what the request and today's date require. If the request is only about the picture (image, colours, layout), return the text unchanged. Never add a fact, number or date that is not in the text or the request. ${lang === "en" ? "Keep the same plain, natural English." : "Keep the same spoken, everyday Persian.\n" + TERM_RULE}${await glossaryBlock(lang === "en" ? "en" : "fa")}
Answer with JSON only: {"text": "..."}`;
  try {
    const raw = String(await openaiScript(prompt, { maxOutputTokens: 1500 }));
    const m = raw.replace(/```json/gi, "").replace(/```/g, "").match(/\{[\s\S]*\}/);
    const out = m ? String(JSON.parse(m[0]).text || "").trim() : "";
    return out || text;
  } catch {
    return text; // the picture edit still goes ahead with the words as they were
  }
}

// One picture changed by the editor's instruction, the rest of it kept: the
// current image is the starting point, not a new drawing. The logo is
// composited again over the same spot, so a model edit cannot smear it.
// Returns the text now on the picture too, so the slide's stored text follows it.
// typed: the text the editor wrote by hand for the picture; it is drawn exactly, and the request (if
// any) then changes only the picture around it.
export async function editPicture(url, instruction, { text = "", typed = "", name = "sugimoto-edit", lang = "fa" } = {}) {
  const own = String(typed || "").trim().slice(0, 1700);
  const ask = String(instruction || "").trim().slice(0, 1500) || (own ? "Replace the words on the picture with the text below. It is the picture's text block by block in reading order, one block per line, the title first: each block replaces the block in the same position, in the same place, size, colours and style. Change nothing else." : "");
  if (!ask) throw new Error("write what should change in this picture");
  const src = await imageBytes(url);
  const now = own || (text ? await rewriteOnPicture(text, ask, lang) : "");
  const rewritten = !!now && now !== String(text).trim();
  const res = await openai().images.edit({ ...COMMON, image: await toFile(src, "current.jpg", { type: "image/jpeg" }), prompt: (lang === "en" ? englishPicturePrompt : (p) => p)(editPrompt(ask, rewritten ? now : text, rewritten)) + (await lessonsBlock("design")) });
  const b64 = res.data && res.data[0] && res.data[0].b64_json;
  if (!b64) throw new Error("the image model returned no image");
  return { ...(await keepImage(await addLogo(Buffer.from(b64, "base64")), `${name}-${Date.now().toString(36)}`)), text: rewritten ? now : text };
}

// The text blocks drawn on a slide, read from the picture itself (Hamed, Oct 27 2026: the stored text
// is often one long line, so the editor could not tell the title from the text). Each block once,
// in reading order, words exactly as drawn; the logo and the slide number are left out.
const PART_ROLES = ["title", "subtitle", "text", "button", "label"];
const VISION_MODEL = process.env.OPENAI_VISION_MODEL || process.env.OPENAI_SCRIPT_MODEL || "gpt-5.6-terra";
export function cleanParts(input) {
  return (Array.isArray(input) ? input : [])
    .map((x) => ({ role: PART_ROLES.includes(x && x.role) ? x.role : "text", text: String((x && x.text) || "").replace(/\s*\n\s*/g, " ").trim().slice(0, 600) }))
    .filter((x) => x.text)
    .slice(0, 12);
}
export async function readSlideParts(url) {
  const buf = await imageBytes(url);
  const mime = buf[0] === 0x89 && buf[1] === 0x50 ? "image/png" : "image/jpeg";
  const prompt = `This is one slide of an Instagram carousel. List every block of text drawn on it, in reading order (the title first). A block is one visual unit: a headline that wraps over two or three lines, or is split into two colours, is ONE block; each paragraph, each bullet or card, and each button or call-to-action box is its own block. Copy the words exactly as drawn, with the same spelling and punctuation; join a block's lines with a space. Leave out the brand logo (SUGIMOTO VISA) and the slide number (like 2/5).
role: "title" for the main headline, "subtitle" for a second, smaller heading line, "text" for a paragraph, bullet or card, "button" for a call-to-action box, "label" for a small tag.
Answer with JSON only: {"parts":[{"role":"title","text":"..."}]}`;
  const resp = await openai().responses.create({
    model: VISION_MODEL,
    input: [{ role: "user", content: [{ type: "input_text", text: prompt }, { type: "input_image", image_url: `data:${mime};base64,${buf.toString("base64")}`, detail: "high" }] }],
    max_output_tokens: 2000,
  });
  const raw = String(resp.output_text || "");
  const m = raw.replace(/```json/gi, "").replace(/```/g, "").match(/\{[\s\S]*\}/);
  const parts = cleanParts(m ? JSON.parse(m[0]).parts : []);
  if (!parts.length) throw new Error("no text could be read from this picture");
  return parts;
}

export async function editSlide(topic, slides, num, instruction, lang = "fa", typed = "", parts = null) {
  const s = slides.find((x) => x.num === Number(num));
  if (!s) throw new Error("no such slide");
  if (!s.image_url) throw new Error("this slide has no picture yet; draw it first");
  const kept = await editPicture(s.image_url, instruction, { text: s.content, typed, name: `${slug(topic)}-${s.num}`, lang });
  s.image_url = kept.url;
  s.kept = kept.kept;
  if (kept.text) s.content = kept.text;
  s.error = "";
  // the blocks as typed stay with the picture they were drawn on, so the editor opens on them again
  const own = cleanParts(parts);
  if (own.length && String(typed || "").trim()) {
    s.parts = own;
    s.parts_of = s.image_url;
  }
  const note = String(instruction || "").trim() || (String(typed || "").trim() ? "text changed by hand" : "");
  s.edits = [...(s.edits || []), note.slice(0, 300)].slice(-5);
  return slides;
}

// Only the public channel: nothing is sent to a Telegram review chat any more (Oct 2026; content
// is reviewed and edited in the app).
export function telegramTarget(target) {
  return target === "public" ? process.env.TELEGRAM_PUBLIC_CHANNEL_ID || process.env.TELEGRAM_CHANNEL_ID || "" : "";
}

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// One Telegram album (up to 10 photos). A photo caption holds 1024 characters,
// so a longer Instagram caption follows the album as its own message.
export async function sendCarousel(carousel, target) {
  const chat = telegramTarget(target);
  if (!chat) throw new Error(target === "public" ? "No public channel is configured" : "No review chat is configured");
  const photos = (carousel.slides || []).filter((s) => s.image_url).slice(0, MAX_SLIDES);
  if (!photos.length) throw new Error("this carousel has no images yet");
  const caption = String(carousel.caption || "").trim();
  const short = caption.length <= 1000;
  const media = photos.map((s, i) => ({
    type: "photo",
    media: s.image_url,
    ...(i === 0 && caption && short ? { caption: esc(caption), parse_mode: "HTML" } : {}),
  }));
  const r = await tgCall("sendMediaGroup", { chat_id: chat, media });
  if (!r.ok) throw new Error("Telegram: " + (r.description || "send failed"));
  if (caption && !short) {
    const r2 = await tgCall("sendMessage", { chat_id: chat, text: esc(caption).slice(0, 4000), parse_mode: "HTML" });
    if (!r2.ok) throw new Error("Telegram (caption): " + (r2.description || "send failed"));
  }
  return { chat, messages: r.result.length };
}

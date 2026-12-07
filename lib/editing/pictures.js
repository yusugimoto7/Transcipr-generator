// Pictures for a motion-graphics plan (Hamed, Dec 7 2026: «بر اساس اسکریپت ویدیو ۳ تا ۵ عکس ساده گرافیکی
// جنریت کن … عکس مهره شطرنج که هیچ ربطی به صحبت‌های ما نداره»): the reel templates drew the same stock
// props in every video (a chess queen, a light bulb, banknotes, an hourglass). english-sugimotovisa's
// storyboard writer now names 3-5 simple objects from what the speaker says, and its worker asks this app
// to draw each one, because the app holds the image model's key and the worker does not. Open to the
// worker like /changed, so the run itself is the check: only a graphics plan still being made gets
// pictures, at most PER_RUN of them.
import OpenAI from "openai";
import sharp from "sharp";
import { get, refresh } from "./store";
import { checkId, stageOf } from "./projects";

const PER_RUN = 8;
const DONE = ["review", "approved", "failed"];
// gpt-image-2 lost transparent backgrounds (a preview that OpenAI ended); the 2.5 models draw them.
// A model that refuses transparency is skipped for the next one; the last resort is an opaque picture on
// plain white, whose white is taken out here.
const MODELS = [process.env.GRAPHICS_IMAGE_MODEL, "gpt-image-2.5-flare", "gpt-image-2.6-flare"].filter(Boolean);
const counts = globalThis.__graphicsPictures || (globalThis.__graphicsPictures = new Map());

let client = null;
function openai() {
  if (!process.env.OPENAI_API_KEY) throw Object.assign(new Error("OPENAI_API_KEY is not set"), { status: 503 });
  if (!client) client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return client;
}

async function draw(prompt) {
  const why = [];
  for (const model of [...new Set(MODELS)]) {
    try {
      const res = await openai().images.generate({ model, prompt, size: "1024x1024", quality: "medium", background: "transparent", output_format: "png", n: 1 });
      const b64 = res.data?.[0]?.b64_json;
      if (b64) return { png: Buffer.from(b64, "base64"), model, keyed: false };
      why.push(`${model}: no image`);
    } catch (e) {
      why.push(`${model}: ${String(e?.message || e).slice(0, 160)}`);
    }
  }
  const model = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
  try {
    const res = await openai().images.generate({ model, prompt: prompt + " The background is plain pure white (#FFFFFF), nothing else on it.", size: "1024x1024", quality: "medium", n: 1 });
    const b64 = res.data?.[0]?.b64_json;
    if (b64) return { png: await whiteOut(Buffer.from(b64, "base64")), model, keyed: true };
  } catch (e) {
    why.push(`${model}: ${String(e?.message || e).slice(0, 160)}`);
  }
  throw new Error("no picture: " + why.join("; "));
}

// Plain white around the object becomes transparent: only white reached from the edges, so white inside
// the object (a page, a label) stays.
async function whiteOut(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const seen = new Uint8Array(w * h);
  const white = (i) => data[i * 4] > 238 && data[i * 4 + 1] > 238 && data[i * 4 + 2] > 238;
  const stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop();
    if (seen[i] || !white(i)) continue;
    seen[i] = 1;
    data[i * 4 + 3] = 0;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

export async function graphicsPicture(runId, prompt) {
  checkId("r", runId);
  prompt = String(prompt || "").trim().slice(0, 3000);
  if (prompt.length < 10) throw Object.assign(new Error("no prompt"), { status: 400 });
  refresh();
  const run = (await get(`runs/${runId}.json`))?.data;
  if (!run || stageOf(run) !== "graphics" || run.step !== "plan" || DONE.includes(run.status))
    throw Object.assign(new Error("pictures are drawn only for a graphics plan that is being made"), { status: 403 });
  const n = counts.get(runId) || 0;
  if (n >= PER_RUN) throw Object.assign(new Error(`at most ${PER_RUN} pictures per plan`), { status: 429 });
  counts.set(runId, n + 1);
  const { png, model, keyed } = await draw(prompt);
  // trimmed to the object and sent as a small webp: the worker keeps it with the plan on the data branch
  const webp = await sharp(png).trim({ threshold: 1 }).resize(900, 900, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88, alphaQuality: 95 }).toBuffer();
  return { webp, model, keyed };
}

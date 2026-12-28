import { spawn } from "child_process";
import { guard, json } from "../../../../../../lib/editing/auth";
import { loadProject, previewOf, voiceOf } from "../../../../../../lib/editing/projects";
import { heavy } from "../../../../../../lib/heavy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The hand editor's «Play sample» for a clip's voice (Hamed, 28 Dec 2026: a Pitch Shifter like Premiere's for sped-up
// voice). The browser's own player can speed a clip up and keep or drop its pitch, but cannot shift the pitch on its
// own, so up to 10 s of the clip is made here with the very filter english-sugimotovisa's hand_edit.py renders with
// (`voice_filter`, kept the same below), from the copy the editor plays.
const MAX_OUT_S = 10;
let rubberband = null;

function run(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [], err = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.on("error", (e) => { clearTimeout(timer); reject(e.code === "ENOENT" ? new Error("ffmpeg is not installed on the server") : e); });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`ffmpeg stopped (${code}): ${Buffer.concat(err).toString().slice(-300)}`));
    });
  });
}

async function hasRubberband() {
  if (rubberband === null) rubberband = (await run(["-hide_banner", "-filters"], 20000).catch(() => Buffer.from(""))).toString().includes(" rubberband ");
  return rubberband;
}

function tempoChain(v) {
  const parts = [];
  while (v > 2) { parts.push(2); v /= 2; }
  while (v < 0.5) { parts.push(0.5); v /= 0.5; }
  parts.push(v);
  return parts.map((x) => `atempo=${x.toFixed(6)}`).join(",");
}

// the same choices as voice_filter in english-sugimotovisa's scripts/hand_edit.py
function voiceFilter(v, g, rb) {
  if (Math.abs(g.shift) < 0.005) {
    if (v === 1) return "anull";
    return g.pitch ? `aresample=48000,asetrate=${(48000 * v).toFixed(3)},aresample=48000` : tempoChain(v);
  }
  const ratio = (g.pitch ? v : 1) * 2 ** (g.shift / 12);
  if (rb) {
    const q = { low: "speed", medium: "consistency", high: "quality" }[g.prec] || "quality";
    return `rubberband=tempo=${v.toFixed(6)}:pitch=${ratio.toFixed(6)}:formant=${g.formant ? "preserved" : "shifted"}:pitchq=${q}`
      + (g.auto ? "" : `:window=${g.window}:transients=${g.transients}`);
  }
  return `aresample=48000,asetrate=${(48000 * ratio).toFixed(3)},aresample=48000,${tempoChain(v / ratio)}`;
}

export async function GET(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const q = new URL(request.url).searchParams;
    const project = await loadProject(g.user, params.id);
    const id = await previewOf(project, q.get("run"));
    const from = Math.max(0, Number(q.get("from")) || 0);
    const to = Number(q.get("to")) || 0;
    const speed = Math.max(0.1, Math.min(100, Number(q.get("speed")) || 1));
    if (!(to > from)) return json({ error: "no clip to play" }, 400);
    const custom = q.get("window") || q.get("transients");
    const voice = voiceOf({ pitch: q.get("pitch") === "1", shift: q.get("shift"), formant: q.get("formant") !== "0", prec: q.get("prec"),
      auto: !custom, window: q.get("window"), transients: q.get("transients") });
    const len = Math.min(to - from, MAX_OUT_S * speed);
    const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
    const af = voiceFilter(speed, voice, await hasRubberband());
    const mp3 = await heavy("ffmpeg", () =>
      run(["-v", "error", "-ss", from.toFixed(3), "-t", len.toFixed(3), "-i", url, "-vn", "-af", `${af},aresample=44100`, "-ac", "1", "-b:a", "96k", "-f", "mp3", "pipe:1"], 90000)
    );
    return new Response(mp3, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=600" } });
  } catch (e) {
    return json({ error: String(e.message || e).slice(0, 300) }, e.status || 500);
  }
}

import { graphicsPicture } from "../../../../../../lib/editing/pictures";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The editing worker (english-sugimotovisa video_stages.py) asks for one picture of a motion-graphics
// plan: {prompt} in, a transparent webp out. Open like /changed; lib/editing/pictures.js checks the run.
export async function POST(request, { params }) {
  try {
    const body = await request.json().catch(() => ({}));
    const { webp, model, keyed } = await graphicsPicture(params.id, body.prompt);
    return new Response(webp, { headers: { "Content-Type": "image/webp", "X-Model": model, "X-Keyed": keyed ? "1" : "0" } });
  } catch (e) {
    return Response.json({ error: String(e.message || e) }, { status: e.status || 500 });
  }
}

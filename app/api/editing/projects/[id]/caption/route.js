import { guard, json } from "../../../../../../lib/editing/auth";
import { captionOf, rewriteCaption, saveCaption } from "../../../../../../lib/editing/captions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Instagram caption of an approved version (`lib/editing/captions.js`): GET ?run= reads it (and
// starts writing it the first time), POST {run_id, action: "write"} writes it again, {run_id, text} keeps
// what was typed. Everyone who may see the project may do these; posting still needs Hamed's approval.
function fail(e) {
  if (e.status) return json({ error: e.message }, e.status);
  console.log("[editing/caption]", e);
  return json({ error: String(e.message || e).slice(0, 300) }, 500);
}

export async function GET(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const run = new URL(request.url).searchParams.get("run") || "";
    return json(await captionOf(g.user, params.id, run));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const body = await request.json();
    const run = String(body.run_id || "");
    if (body.action === "write") return json(await rewriteCaption(g.user, params.id, run));
    return json(await saveCaption(g.user, params.id, run, body.text));
  } catch (e) {
    return fail(e);
  }
}

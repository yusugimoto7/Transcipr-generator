import { guard, json } from "../../../../../../lib/editing/auth";
import { loadProject } from "../../../../../../lib/editing/projects";
import { HttpError } from "../../../../../../lib/calendar/model";
import { addFromProject, cardsForProject } from "../../../../../../lib/calendar/fromProject";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// «Add to content calendar» on a project's approved files: which versions are on the calendar
// already (GET), and one more as a draft Reel card with a caption written from its subtitles (POST).
// Everyone who may see the project may add; posting still needs Hamed's approval of the card.
function fail(e) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  console.log("[editing/calendar]", e);
  return json({ error: String(e.message || e).slice(0, 300) }, 500);
}

export async function GET(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const p = await loadProject(g.user, params.id);
    return json({ cards: await cardsForProject(p.id) });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const body = await request.json();
    return json({ card: await addFromProject(g.user, { ...body, project_id: params.id }) });
  } catch (e) {
    return fail(e);
  }
}

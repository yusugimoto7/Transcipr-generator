import { guard, json } from "../../../../../../lib/editing/auth";
import { loadProject, rerun } from "../../../../../../lib/editing/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Apply the corrections (or retry a failed version): starts the next version.
export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const project = await loadProject(g.user, params.id);
    const body = await request.json().catch(() => ({}));
    // run_id: the version shown, whose step gets the next version (subtitles and graphics go on side by side)
    return json({ run: await rerun(g.user, project, body.run_id ? String(body.run_id) : undefined) });
  } catch (e) {
    return json({ error: String(e.message || e) }, e.status || 500);
  }
}

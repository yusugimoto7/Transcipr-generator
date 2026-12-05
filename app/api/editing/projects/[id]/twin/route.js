import { guard, json } from "../../../../../../lib/editing/auth";
import { loadProject, remakeTwin } from "../../../../../../lib/editing/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST { script }: the twin video made again from this script, as the project's next version.
export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const project = await loadProject(g.user, params.id);
    const body = await request.json().catch(() => ({}));
    return json({ run: await remakeTwin(g.user, project, body.script) });
  } catch (e) {
    return json({ error: String(e.message || e) }, e.status || 500);
  }
}

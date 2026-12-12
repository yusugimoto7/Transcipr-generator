import { guard, json } from "../../../../../../lib/editing/auth";
import { loadProject, reopen } from "../../../../../../lib/editing/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST { run_id }: take an approved version back to editing (it is in review again, and the latest version).
// Its file in Drive stays; it is approved again like any other version.
export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const project = await loadProject(g.user, params.id);
    const body = await request.json().catch(() => ({}));
    return json({ ok: true, run_id: await reopen(g.user, project, String(body.run_id || "")) });
  } catch (e) {
    return json({ error: String(e.message || e) }, e.status || 500);
  }
}

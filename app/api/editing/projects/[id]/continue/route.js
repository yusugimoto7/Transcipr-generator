import { guard, json } from "../../../../../../lib/editing/auth";
import { loadProject, continueFrom } from "../../../../../../lib/editing/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST { run_id }: the project continues from that approved version (cut, dub, twin or subtitles), so the
// steps after it are offered again and start from its file. Nothing is made and nothing is deleted.
export async function POST(request, { params }) {
  const g = await guard(request);
  if (g.res) return g.res;
  try {
    const project = await loadProject(g.user, params.id);
    const body = await request.json().catch(() => ({}));
    return json({ ok: true, run_id: await continueFrom(g.user, project, String(body.run_id || "")) });
  } catch (e) {
    return json({ error: String(e.message || e) }, e.status || 500);
  }
}

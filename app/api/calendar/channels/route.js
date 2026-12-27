import { guard, json } from "../../../../lib/editing/auth";
import { channelStatus, dryRun, autoPublish, platformPosting } from "../../../../lib/calendar/publisher";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin only: every publishing channel's real state (each Instagram page apart) and how publishing is
// set, for Settings → Connections and Publishing (Hamed, Dec 27 2026: the calendar's Channels window
// moved there).
export async function GET(request) {
  const g = await guard(request, { admin: true });
  if (g.res) return g.res;
  try {
    return json({
      channels: await channelStatus(),
      settings: { dry_run: dryRun(), autopublish: autoPublish(), platform_posting: platformPosting() },
    });
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
}

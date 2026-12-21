import { guard } from "@/lib/server/auth";
import { after } from "next/server";
import { cachedAdGroupTracker } from "@/lib/server/tracker-cache";
import {
  refreshAdGroupTracker,
  savedAdGroupTracker,
} from "@/lib/server/ad-group-tracker";
export async function GET(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  const saved = await cachedAdGroupTracker();
  return Response.json(saved.data, {
    headers: { "Cache-Control": "no-store", "X-Tracker-Cache": saved.cache },
  });
}

// Explicit owner action may use the existing manual reserve; all hard daily
// limits, request pacing and provider cooldowns still apply.
export async function POST(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  const saved = await savedAdGroupTracker();
  if (saved.syncRunning)
    return Response.json(
      { message: "Tracker sync is already running." },
      { status: 202 },
    );
  after(async () => {
    try {
      await refreshAdGroupTracker(undefined, {
        background: false,
        force: true,
      });
    } catch {
      console.error("Manual tracker sync failed.");
    }
  });
  return Response.json(
    {
      message:
        "Tracker sync requested. Saved rows will update as accounts finish.",
    },
    { status: 202 },
  );
}

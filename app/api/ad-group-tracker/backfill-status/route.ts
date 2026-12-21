import { guard } from "@/lib/server/auth";
import { backfillTrackerStatus } from "@/lib/server/tracker-status-backfill";
export async function POST(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  try {
    const input = await request.json();
    if (
      typeof input.customerId !== "string" ||
      !/^\d+$/.test(input.customerId) ||
      (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
    )
      throw Error("Provide a customer ID and optional dryRun boolean.");
    return Response.json(
      await backfillTrackerStatus(input.customerId, input.dryRun === true),
    );
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "ChangeStatus backfill failed.",
      },
      { status: 400 },
    );
  }
}

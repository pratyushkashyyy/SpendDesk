import { guard } from "@/lib/server/auth";
import { importTrackerSheet } from "@/lib/server/tracker-sheet-import";
export async function POST(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  const text = await request.text();
  if (Buffer.byteLength(text) > 1_000_000)
    return Response.json(
      { error: "Sheet import exceeds 1 MB." },
      { status: 413 },
    );
  try {
    const input = JSON.parse(text);
    if (
      typeof input.csv !== "string" ||
      typeof input.sourceUrl !== "string" ||
      (input.dryRun !== undefined && typeof input.dryRun !== "boolean")
    )
      throw Error("Provide the source Sheet URL and CSV data.");
    return Response.json(await importTrackerSheet(input));
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Sheet import failed.",
      },
      { status: 400 },
    );
  }
}

import { guard } from "@/lib/server/auth";
import { redisHealth } from "@/lib/server/redis-cache";
export async function GET(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  return Response.json(
    { redis: await redisHealth() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

import { createHash } from "node:crypto";
import { db } from "./db";
import { cachedJson } from "./redis-cache";

// Preserve PostgreSQL Date values, including Dates nested in arrays, without
// converting report date strings or missing numeric values to another type.
export function packReadValue(value: unknown) {
  return JSON.stringify(
    { present: value !== undefined, value },
    function (key, item) {
      const original = this[key];
      return original instanceof Date
        ? { __spenddesk_date__: original.toISOString() }
        : item;
    },
  );
}
export function unpackReadValue<T>(wire: string): T {
  const decoded = JSON.parse(wire, (_key, item) => {
    if (
      item &&
      typeof item === "object" &&
      Object.keys(item).length === 1 &&
      typeof item.__spenddesk_date__ === "string"
    ) {
      const date = new Date(item.__spenddesk_date__);
      if (!Number.isFinite(date.getTime())) throw Error("Invalid cached date");
      return date;
    }
    return item;
  });
  if (typeof decoded?.present !== "boolean")
    throw Error("Invalid read-cache envelope");
  return (decoded.present ? decoded.value : undefined) as T;
}
export async function cachedRead<T>(
  name: string,
  params: unknown,
  load: () => Promise<T>,
  ttlSeconds = 60,
) {
  if (!process.env.REDIS_URL)
    return { value: await load(), cache: "bypass" as const };
  const [state] =
    await db()`SELECT revision::text FROM app_read_cache_state WHERE singleton=TRUE`;
  const digest = createHash("sha256")
    .update(JSON.stringify(params))
    .digest("hex");
  const result = await cachedJson<{ wire: string }>(
    `spenddesk:read:v1:${new URL(process.env.DATABASE_URL!).pathname}:${name}:${state.revision}:${digest}`,
    async () => ({ wire: packReadValue(await load()) }),
    (value): value is { wire: string } => {
      if (
        !value ||
        typeof value !== "object" ||
        typeof (value as any).wire !== "string"
      )
        return false;
      try {
        unpackReadValue((value as any).wire);
        return true;
      } catch {
        return false;
      }
    },
    ttlSeconds,
  );
  return { value: unpackReadValue<T>(result.value.wire), cache: result.cache };
}
export async function readData<T>(
  name: string,
  params: unknown,
  load: () => Promise<T>,
  ttlSeconds = 60,
): Promise<T> {
  return (await cachedRead(name, params, load, ttlSeconds)).value;
}

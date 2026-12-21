import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "redis";
import {
  cachedJson,
  closeRedisCache,
  redisHealth,
} from "../../lib/server/redis-cache";
test(
  "Redis caches saved JSON with expiry, replaces corrupt values and falls back on errors",
  { skip: !process.env.REDIS_TEST_URL },
  async () => {
    const url = new URL(process.env.REDIS_TEST_URL!);
    if (url.hostname !== "127.0.0.1" || url.port !== "16379")
      throw Error("Isolated Redis test server required.");
    process.env.REDIS_URL = url.toString();
    const client = createClient({ url: url.toString() });
    client.on("error", () => {});
    await client.connect();
    const key = "spenddesk:test:" + randomUUID();
    const valid = (value: unknown): value is { number: number } =>
      !!value &&
      typeof value === "object" &&
      typeof (value as any).number === "number";
    let loads = 0;
    const load = async () => ({ number: ++loads });
    try {
      assert.deepEqual(await redisHealth(), {
        configured: true,
        connected: true,
      });
      assert.equal((await cachedJson(key, load, valid)).cache, "miss");
      assert.ok((await client.ttl(key)) > 0);
      assert.equal((await cachedJson(key, load, valid)).cache, "hit");
      assert.equal(loads, 1);
      await client.set(key, "broken");
      assert.equal((await cachedJson(key, load, valid)).value.number, 2);
      await client.set(key, JSON.stringify({ wrong: true }));
      assert.equal((await cachedJson(key, load, valid)).value.number, 3);
      await client.del(key);
      await assert.rejects(
        cachedJson(
          key,
          async () => {
            throw Error("Database unavailable");
          },
          valid,
        ),
        /Database unavailable/,
      );
      assert.equal(await client.get(key), null);
      closeRedisCache();
      process.env.REDIS_URL = "redis://127.0.0.1:1";
      assert.equal((await cachedJson(key, load, valid)).cache, "unavailable");
      assert.deepEqual(await redisHealth(), {
        configured: true,
        connected: false,
      });
      closeRedisCache();
      process.env.REDIS_URL = "invalid-url";
      assert.equal((await cachedJson(key, load, valid)).cache, "unavailable");
      closeRedisCache();
      delete process.env.REDIS_URL;
      assert.equal((await cachedJson(key, load, valid)).cache, "bypass");
    } finally {
      await client.del(key);
      client.destroy();
      closeRedisCache();
      delete process.env.REDIS_URL;
    }
  },
);

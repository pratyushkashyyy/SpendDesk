import { createClient } from "redis";
type Client = ReturnType<typeof createClient>;
type State = {
  client?: Client;
  connecting?: Promise<Client | null>;
  retryAt: number;
  url?: string;
};
const globals = globalThis as unknown as { spenddeskRedis?: State };
const state = (globals.spenddeskRedis ??= { retryAt: 0 });

async function deadline<T>(operation: Promise<T>, ms = 350): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("Redis cache timeout")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function unavailable(client: Client) {
  if (state.client === client) state.client = undefined;
  if (client.isOpen) client.destroy();
  state.retryAt = Date.now() + 5000;
}
async function redisClient(): Promise<Client | null> {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (state.url !== url) {
    if (state.client?.isOpen) state.client.destroy();
    state.client = undefined;
    state.retryAt = 0;
    state.url = url;
  }
  if (state.client?.isReady) return state.client;
  if (state.connecting) return state.connecting;
  if (Date.now() < state.retryAt) return null;
  let client: Client;
  try {
    client = createClient({
      url,
      disableOfflineQueue: true,
      socket: { connectTimeout: 500, reconnectStrategy: false },
    });
  } catch {
    state.retryAt = Date.now() + 5000;
    return null;
  }
  // An error listener is required even when commands are handled with try/catch.
  // Never log connection URLs, credentials, or source data.
  client.on("error", () => {});
  state.client = client;
  state.connecting = deadline(client.connect(), 750)
    .then(() => client)
    .catch(() => {
      unavailable(client);
      return null;
    })
    .finally(() => {
      state.connecting = undefined;
    });
  return state.connecting;
}
export async function cachedJson<T>(
  key: string,
  load: () => Promise<T>,
  valid: (value: unknown) => value is T,
  ttlSeconds = 60,
) {
  const client = await redisClient();
  let cache: "hit" | "miss" | "bypass" | "unavailable" = client
    ? "miss"
    : process.env.REDIS_URL
      ? "unavailable"
      : "bypass";
  if (client) {
    try {
      const raw = await deadline(client.get(key));
      if (raw) {
        try {
          const value: unknown = JSON.parse(raw);
          if (valid(value)) return { value, cache: "hit" as const };
        } catch {
          /* Replace malformed cached values from PostgreSQL. */
        }
      }
    } catch {
      unavailable(client);
      cache = "unavailable";
    }
  }
  const value = await load();
  if (client?.isReady) {
    try {
      await deadline(
        client.set(key, JSON.stringify(value), { EX: ttlSeconds }),
      );
    } catch {
      unavailable(client);
      cache = "unavailable";
    }
  }
  return { value, cache };
}
export async function redisHealth() {
  if (!process.env.REDIS_URL) return { configured: false, connected: false };
  const client = await redisClient();
  if (!client) return { configured: true, connected: false };
  try {
    return {
      configured: true,
      connected: (await deadline(client.ping())) === "PONG",
    };
  } catch {
    unavailable(client);
    return { configured: true, connected: false };
  }
}
export function closeRedisCache() {
  if (state.client?.isOpen) state.client.destroy();
  state.client = undefined;
  state.url = undefined;
  state.retryAt = 0;
}

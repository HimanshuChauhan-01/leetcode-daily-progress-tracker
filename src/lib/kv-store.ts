/**
 * Clean JSON key-value persistence adapter for Next.js + Vercel:
 * - Production/Vercel: Upstash Redis hash (@upstash/redis) + @vercel/functions Runtime Cache.
 * - Local dev/tests without Redis credentials: in-memory fallback Map.
 */

import { Redis } from "@upstash/redis";
import { getCache } from "@vercel/functions";

export interface JsonKvStore {
  get(key: string, opts?: { type?: "json" }): Promise<unknown | null>;
  getManyJson(keys: string[]): Promise<Map<string, unknown | null>>;
  setJSON(key: string, value: unknown): Promise<void>;
}

const REDIS_HASH_KEY = "tracker:kv:v1";
const VERCEL_KV_TTL_SECONDS = 6 * 3600;
const COHORT_STATE_TTL_SECONDS = 15 * 60;

const memoryKvFallback = new Map<string, unknown>();
let cachedRedisClient: Redis | null = null;

function getUpstashCredentials(): { url: string; token: string } | null {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ""
  ).trim();
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ""
  ).trim();
  if (url && token) {
    return { url, token };
  }
  return null;
}

function getRedisClient(): Redis | null {
  if (cachedRedisClient) return cachedRedisClient;
  const creds = getUpstashCredentials();
  if (!creds) return null;
  cachedRedisClient = new Redis({
    url: creds.url,
    token: creds.token,
    automaticDeserialization: false,
  });
  return cachedRedisClient;
}

function hasVercelCacheBacking(): boolean {
  return Boolean(getUpstashCredentials() || process.env.VERCEL);
}

function kvCache() {
  return getCache({ namespace: "tracker-kv" });
}

function cohortStateCache() {
  return getCache({ namespace: "cohort-state" });
}

function sanitizeCacheName(key: string): string {
  return key.replace(/[^a-zA-Z0-9._:/-]/g, "_").slice(0, 120);
}

function parseJsonString(raw: unknown): unknown | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

const upstashRedisStoreAdapter: JsonKvStore = {
  async get(key: string): Promise<unknown | null> {
    try {
      const cached = await kvCache().get(key);
      if (cached !== null && cached !== undefined) {
        return cached;
      }
    } catch {
      // Ignore Runtime Cache errors outside Vercel runtime
    }

    const redis = getRedisClient();
    if (!redis) return null;
    const raw = await redis.hget<string>(REDIS_HASH_KEY, key);
    const parsed = parseJsonString(raw);
    if (parsed !== null) {
      try {
        await kvCache().set(key, parsed, {
          ttl: VERCEL_KV_TTL_SECONDS,
          tags: ["tracker-kv"],
          name: sanitizeCacheName(key),
        });
      } catch {
        // Ignore Runtime Cache write failures
      }
    }
    return parsed;
  },

  async getManyJson(keys: string[]): Promise<Map<string, unknown | null>> {
    const out = new Map<string, unknown | null>();
    if (keys.length === 0) return out;

    const missing: string[] = [];
    await Promise.all(
      keys.map(async (k) => {
        try {
          const cached = await kvCache().get(k);
          if (cached !== null && cached !== undefined) {
            out.set(k, cached);
            return;
          }
        } catch {
          // Ignore Runtime Cache errors outside Vercel runtime
        }
        missing.push(k);
      })
    );

    if (missing.length > 0) {
      const redis = getRedisClient();
      if (redis) {
        const rawList = (await redis.hmget(
          REDIS_HASH_KEY,
          ...missing
        )) as unknown as Array<string | null>;
        await Promise.all(
          missing.map(async (k, idx) => {
            const parsed = parseJsonString(Array.isArray(rawList) ? rawList[idx] : null);
            out.set(k, parsed);
            if (parsed !== null) {
              try {
                await kvCache().set(k, parsed, {
                  ttl: VERCEL_KV_TTL_SECONDS,
                  tags: ["tracker-kv"],
                  name: sanitizeCacheName(k),
                });
              } catch {
                // Ignore Runtime Cache write failures
              }
            }
          })
        );
      } else {
        missing.forEach((k) => out.set(k, null));
      }
    }

    return out;
  },

  async setJSON(key: string, value: unknown): Promise<void> {
    const redis = getRedisClient();
    if (!redis) {
      throw new Error("Upstash Redis client is not configured.");
    }
    await redis.hset(REDIS_HASH_KEY, { [key]: JSON.stringify(value) });
    try {
      await kvCache().set(key, value, {
        ttl: VERCEL_KV_TTL_SECONDS,
        tags: ["tracker-kv"],
        name: sanitizeCacheName(key),
      });
    } catch {
      // Ignore Runtime Cache write failures
    }
  },
};

const memoryStoreAdapter: JsonKvStore = {
  async get(key: string) {
    return memoryKvFallback.has(key) ? (memoryKvFallback.get(key) ?? null) : null;
  },
  async getManyJson(keys: string[]) {
    const map = new Map<string, unknown | null>();
    keys.forEach((k) =>
      map.set(k, memoryKvFallback.has(k) ? (memoryKvFallback.get(k) ?? null) : null)
    );
    return map;
  },
  async setJSON(key: string, value: unknown) {
    memoryKvFallback.set(key, value);
  },
};

export function getTrackerStore(): JsonKvStore {
  if (getUpstashCredentials()) {
    return upstashRedisStoreAdapter;
  }
  return memoryStoreAdapter;
}

export async function getCohortStateCache<T>(todayStr: string): Promise<T | null> {
  if (!hasVercelCacheBacking()) return null;
  try {
    const hit = await cohortStateCache().get(`state:${todayStr}`);
    return (hit as T) ?? null;
  } catch {
    return null;
  }
}

export async function setCohortStateCache(
  todayStr: string,
  value: unknown,
  ttlSeconds: number = COHORT_STATE_TTL_SECONDS
): Promise<void> {
  if (!hasVercelCacheBacking()) return;
  try {
    await cohortStateCache().set(`state:${todayStr}`, value, {
      ttl: ttlSeconds,
      tags: ["cohort-state"],
      name: `cohort_state_${todayStr}`,
    });
  } catch {
    // Ignore Runtime Cache errors
  }
}

export async function invalidateCohortStateCache(): Promise<void> {
  if (!hasVercelCacheBacking()) return;
  try {
    await cohortStateCache().expireTag("cohort-state");
  } catch {
    // Ignore Runtime Cache errors
  }
}

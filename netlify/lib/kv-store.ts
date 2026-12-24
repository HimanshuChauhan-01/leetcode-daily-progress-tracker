/**
 * Platform-agnostic JSON key-value persistence adapter:
 * - On Netlify: uses @netlify/blobs ("leetcode-tracker-v1", strong consistency).
 * - On Vercel: uses @vercel/blob (private store) + @vercel/functions Runtime Cache.
 * - In local tests without cloud storage credentials: falls back to in-memory storage.
 */

import { get as blobGet, put as blobPut } from "@vercel/blob";
import { getCache } from "@vercel/functions";

export interface JsonKvStore {
  get(key: string, opts?: { type?: "json" }): Promise<unknown | null>;
  setJSON(key: string, value: unknown): Promise<void>;
}

const NETLIFY_STORE_NAME = "leetcode-tracker-v1";
const VERCEL_KV_TTL_SECONDS = 6 * 3600;
const COHORT_STATE_TTL_SECONDS = 45;

const memoryKvFallback = new Map<string, unknown>();
let cachedNetlifyStore: JsonKvStore | null = null;

function isNetlifyRuntime(): boolean {
  return typeof (globalThis as { Netlify?: unknown }).Netlify !== "undefined";
}

function isVercelBlobConfigured(): boolean {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN ||
      (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN) ||
      process.env.BLOB_STORE_ID
  );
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

function encodeBlobPath(key: string): string {
  const clean = key.replace(/^\/+/, "");
  return `kv/${clean}.json`;
}

async function createNetlifyStoreAdapter(): Promise<JsonKvStore> {
  if (cachedNetlifyStore) return cachedNetlifyStore;
  const { getStore } = await import("@netlify/blobs");
  const rawStore = getStore({ name: NETLIFY_STORE_NAME, consistency: "strong" });
  cachedNetlifyStore = {
    async get(key: string) {
      return (await rawStore.get(key, { type: "json" })) ?? null;
    },
    async setJSON(key: string, value: unknown) {
      await rawStore.setJSON(key, value);
    },
  };
  return cachedNetlifyStore;
}

const vercelBlobStoreAdapter: JsonKvStore = {
  async get(key: string): Promise<unknown | null> {
    try {
      const cached = await kvCache().get(key);
      if (cached !== null && cached !== undefined) {
        return cached;
      }
    } catch {
      // Ignore Runtime Cache errors outside Vercel runtime
    }

    try {
      const res = await blobGet(encodeBlobPath(key), {
        access: "private",
        useCache: false,
      });
      if (!res || res.statusCode !== 200 || !res.stream) {
        return null;
      }
      const text = await new Response(res.stream).text();
      const parsed = JSON.parse(text) as unknown;
      try {
        await kvCache().set(key, parsed, {
          ttl: VERCEL_KV_TTL_SECONDS,
          tags: ["tracker-kv"],
          name: sanitizeCacheName(key),
        });
      } catch {
        // Ignore Runtime Cache write failures
      }
      return parsed;
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "BlobNotFoundError") return null;
      throw err;
    }
  },

  async setJSON(key: string, value: unknown): Promise<void> {
    await blobPut(encodeBlobPath(key), JSON.stringify(value), {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: "application/json",
      cacheControlMaxAge: 60,
    });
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
  async setJSON(key: string, value: unknown) {
    memoryKvFallback.set(key, value);
  },
};

export function getTrackerStore(): JsonKvStore {
  if (isNetlifyRuntime()) {
    return {
      async get(key: string) {
        const s = await createNetlifyStoreAdapter();
        return s.get(key, { type: "json" });
      },
      async setJSON(key: string, value: unknown) {
        const s = await createNetlifyStoreAdapter();
        return s.setJSON(key, value);
      },
    };
  }
  if (isVercelBlobConfigured()) {
    return vercelBlobStoreAdapter;
  }
  return memoryStoreAdapter;
}

export async function getCohortStateCache<T>(todayStr: string): Promise<T | null> {
  if (!isVercelBlobConfigured() && !process.env.VERCEL) return null;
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
  if (!isVercelBlobConfigured() && !process.env.VERCEL) return;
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
  if (!isVercelBlobConfigured() && !process.env.VERCEL) return;
  try {
    await cohortStateCache().expireTag("cohort-state");
  } catch {
    // Ignore Runtime Cache errors
  }
}

import type { CohortState } from "../types/cohort";

const RAW_RENDER_BASE = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
const RENDER_FAST_TIMEOUT_MS = 5500;

export type ApiBackendKind = "render" | "vercel";

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      cache: "no-store",
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers || {}) },
      signal: controller.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Loads cohort state from Render backend if VITE_API_BASE_URL is configured and responsive.
 * If Render free-tier is cold-sleeping (>5.5s), automatically serves from Vercel's /api/state
 * (backed by the same Upstash Redis store) with zero user wait, while waking Render in the background.
 */
export async function fetchCohortState(): Promise<{
  data: CohortState;
  backend: ApiBackendKind;
}> {
  if (RAW_RENDER_BASE) {
    try {
      const data = await fetchJsonWithTimeout<CohortState>(
        `${RAW_RENDER_BASE}/api/state`,
        { method: "GET" },
        RENDER_FAST_TIMEOUT_MS
      );
      return { data, backend: "render" };
    } catch {
      // Wake Render silently for future requests, and immediately serve from Vercel Edge + Upstash
      void fetch(`${RAW_RENDER_BASE}/api/health`, { mode: "cors" }).catch(() => undefined);
    }
  }

  const data = await fetchJsonWithTimeout<CohortState>("/api/state", { method: "GET" }, 12000);
  return { data, backend: data.api_source ?? "vercel" };
}

export async function refreshParticipant(
  username: string,
  markGlobalRefresh: boolean,
  preferBackend: ApiBackendKind
): Promise<unknown> {
  const body = JSON.stringify({ username, mark_global_refresh: markGlobalRefresh });

  if (RAW_RENDER_BASE && preferBackend === "render") {
    try {
      return await fetchJsonWithTimeout(
        `${RAW_RENDER_BASE}/api/refresh`,
        { method: "POST", body },
        15000
      );
    } catch {
      // Fall back to Vercel /api/refresh on transient Render sleep/timeout
    }
  }

  return fetchJsonWithTimeout("/api/refresh", { method: "POST", body }, 15000);
}

export function getRenderBaseUrl(): string {
  return RAW_RENDER_BASE;
}

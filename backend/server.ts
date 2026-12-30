/**
 * Standalone Express backend for Render hosting.
 * Serves /api/health, /api/state, /api/refresh, and runs a 15-minute background cohort sync loop.
 */

import cors from "cors";
import express from "express";
import { FIXED_COHORT } from "../netlify/lib/cohort.ts";
import { runScheduledCohortSync } from "../netlify/lib/cron-service.ts";
import { getIstNowIso, getLeetCodeTodayStr } from "../netlify/lib/date.ts";
import { refreshMemberRequest } from "../netlify/lib/refresh-service.ts";
import { getTodayCohortProgress } from "../netlify/lib/store.ts";

const PORT = Number(process.env.PORT || 3001);
const SYNC_INTERVAL_MS = 15 * 60 * 1000;
const MEMORY_CACHE_TTL_MS = 30 * 1000;

const app = express();

const allowedOrigins = (process.env.ALLOWED_ORIGIN || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (
        origin.startsWith("http://localhost:") ||
        origin.startsWith("http://127.0.0.1:") ||
        origin === "https://leetcode-daily-tracker-2026.vercel.app" ||
        /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
        allowedOrigins.includes(origin)
      ) {
        return callback(null, true);
      }
      return callback(null, true); // Public read-only cohort panel
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "64kb" }));

let cachedStatePayload: Awaited<ReturnType<typeof getTodayCohortProgress>> | null = null;
let cachedStateAtMs = 0;
let cachedStateDate = "";
let syncInProgress = false;
let lastBackgroundSyncIst: string | null = null;
let lastBackgroundSyncError: string | null = null;

function invalidateMemoryState() {
  cachedStatePayload = null;
  cachedStateAtMs = 0;
}

async function loadStateWithMemoryCache() {
  const todayStr = getLeetCodeTodayStr();
  const ageMs = Date.now() - cachedStateAtMs;
  if (
    cachedStatePayload &&
    cachedStateDate === todayStr &&
    ageMs >= 0 &&
    ageMs < MEMORY_CACHE_TTL_MS
  ) {
    return cachedStatePayload;
  }

  const fresh = await getTodayCohortProgress();
  cachedStatePayload = fresh;
  cachedStateDate = fresh.ist_date;
  cachedStateAtMs = Date.now();
  return fresh;
}

async function triggerBackgroundSync(reason: string) {
  if (syncInProgress) return;
  syncInProgress = true;
  try {
    const res = await runScheduledCohortSync();
    lastBackgroundSyncIst = getIstNowIso();
    lastBackgroundSyncError = null;
    invalidateMemoryState();
    console.log(
      `[render-sync:${reason}] synced ${res.lcSyncedCount} LC & ${res.cfSyncedCount} CF for ${res.todayStr}`
    );
  } catch (err) {
    lastBackgroundSyncError = err instanceof Error ? err.message : String(err);
    console.error(`[render-sync:${reason}] failed:`, err);
  } finally {
    syncInProgress = false;
  }
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "cohort-tracker-backend",
    host: "render",
    ist_date: getLeetCodeTodayStr(),
    cohort_count: FIXED_COHORT.length,
    uptime_sec: Math.round(process.uptime()),
    sync_in_progress: syncInProgress,
    last_background_sync_ist: lastBackgroundSyncIst,
    last_background_sync_error: lastBackgroundSyncError,
  });
});

app.get("/api/state", async (_req, res) => {
  try {
    const cohort = await loadStateWithMemoryCache();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ...cohort,
      api_source: "render",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load today's progress.";
    console.error("[GET /api/state] error:", err);
    res.status(500).json({ error: message });
  }
});

app.post("/api/refresh", async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      username?: string;
      mark_global_refresh?: boolean;
    };
    const result = await refreshMemberRequest(body);
    invalidateMemoryState();
    res.status(result.status).json(result.payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to refresh participant.";
    console.error("[POST /api/refresh] error:", err);
    res.status(500).json({ error: message });
  }
});

app.post("/api/sync", async (req, res) => {
  const configuredSecret = (process.env.SYNC_SECRET || "").trim();
  if (configuredSecret) {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${configuredSecret}`) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
  }
  if (syncInProgress) {
    res.status(202).json({ ok: true, status: "already_running" });
    return;
  }
  void triggerBackgroundSync("manual-endpoint");
  res.status(202).json({ ok: true, status: "started" });
});

app.listen(PORT, () => {
  console.log(`Cohort Tracker backend listening on port ${PORT} (${FIXED_COHORT.length} members)`);
  // Warm state & kick off background sync shortly after boot if needed
  setTimeout(() => {
    void triggerBackgroundSync("startup");
  }, 5000);
  setInterval(() => {
    void triggerBackgroundSync("interval-15m");
  }, SYNC_INTERVAL_MS);
});

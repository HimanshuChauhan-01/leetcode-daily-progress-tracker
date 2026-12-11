/**
 * Cohort loader: reads the roster from Netlify env vars (COHORT_CSV_B64 or COHORT_CSV)
 * or local sample_participants.csv (gitignored) so student details are never stored in Git.
 * Supports dual LeetCode IDs and optional Codeforces handles (Name,ID,AltID,CF).
 */

import fs from "node:fs";
import path from "node:path";

export const DAILY_TARGET = 3;

export interface CohortMember {
  name: string;
  username: string;
  alt_usernames?: readonly string[];
  cf_handle?: string;
}

export function parseCohortCsv(csvText: string): CohortMember[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];
  const startIdx = lines[0].toLowerCase().startsWith("name,") ? 1 : 0;
  const members: CohortMember[] = [];

  for (let i = startIdx; i < lines.length; i++) {
    const [rawName = "", rawId = "", rawAlt = "", rawCf = ""] = lines[i]
      .split(",")
      .map((s) => s.trim());
    if (!rawName || !rawId) continue;
    const member: CohortMember = { name: rawName, username: rawId };
    if (rawAlt) member.alt_usernames = [rawAlt];
    if (rawCf) member.cf_handle = rawCf;
    members.push(member);
  }
  return members;
}

function readEnv(key: string): string | undefined {
  try {
    const netlifyGlobal = (globalThis as { Netlify?: { env?: { get?: (k: string) => string | undefined } } }).Netlify;
    const fromNetlify = netlifyGlobal?.env?.get?.(key);
    if (fromNetlify) return fromNetlify;
  } catch {
    // Ignore when running outside Netlify runtime
  }
  return typeof process !== "undefined" ? process.env[key] : undefined;
}

function loadCohortMembers(): CohortMember[] {
  const b64 = readEnv("COHORT_CSV_B64")?.trim();
  if (b64) {
    return parseCohortCsv(Buffer.from(b64, "base64").toString("utf8"));
  }

  const rawCsv = readEnv("COHORT_CSV")?.trim();
  if (rawCsv) {
    return parseCohortCsv(rawCsv);
  }

  try {
    const localPath = path.resolve(process.cwd(), "sample_participants.csv");
    if (fs.existsSync(localPath)) {
      return parseCohortCsv(fs.readFileSync(localPath, "utf8"));
    }
  } catch {
    // Ignore filesystem errors in restricted environments
  }

  return [];
}

export const FIXED_COHORT: readonly CohortMember[] = loadCohortMembers();

export function getMemberUsernames(member: CohortMember): string[] {
  return [member.username, ...(member.alt_usernames ?? [])];
}

export const FIXED_COHORT_USERNAMES: readonly string[] = FIXED_COHORT.map((m) => m.username);

export const COHORT_KEY_MAP = new Map<string, string>();
export const COHORT_MEMBER_MAP = new Map<string, CohortMember>();

for (const member of FIXED_COHORT) {
  for (const uname of getMemberUsernames(member)) {
    COHORT_KEY_MAP.set(uname.toLowerCase(), uname);
    COHORT_MEMBER_MAP.set(uname.toLowerCase(), member);
  }
}

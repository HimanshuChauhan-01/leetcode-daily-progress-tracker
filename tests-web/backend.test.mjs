import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  COHORT_KEY_MAP,
  DAILY_TARGET,
  FIXED_COHORT,
  FIXED_COHORT_USERNAMES,
  parseCohortCsv,
} from "../netlify/lib/cohort.ts";
import {
  getIstDayBoundsUtc,
  getLeetCodeDayBoundsUtc,
  utcSecondsToIstDateStr,
  utcSecondsToLeetCodeDateStr,
} from "../netlify/lib/date.ts";
import { fetchUserSubmissions } from "../netlify/lib/leetcode.ts";
import {
  buildRecentContestLeaderboards,
  pickBestContestProfile,
  pickBestSnapshot,
} from "../netlify/lib/store.ts";

test("parseCohortCsv and FIXED_COHORT parse three-column Name,ID,AltID CSV", () => {
  const sampleParsed = parseCohortCsv(
    "Name,ID,AltID\nStudent One,example_user1,\nStudent Two,example_user2,example_user2_alt\n"
  );
  assert.deepEqual(sampleParsed, [
    { name: "Student One", username: "example_user1" },
    { name: "Student Two", username: "example_user2", alt_usernames: ["example_user2_alt"] },
  ]);

  const csvPath = path.resolve(process.cwd(), "sample_participants.csv");
  if (fs.existsSync(csvPath)) {
    const parsed = parseCohortCsv(fs.readFileSync(csvPath, "utf8"));
    assert.deepEqual([...FIXED_COHORT], parsed);
    assert.equal(FIXED_COHORT_USERNAMES.length, parsed.length);
    assert.ok(COHORT_KEY_MAP.size >= parsed.length);
  }
  assert.equal(DAILY_TARGET, 3);
});

test("Dual-ID members pick best daily solve count and best contest rating independently", () => {
  const member = {
    name: "Student One",
    username: "student_primary",
    alt_usernames: ["student_alt"],
  };

  const snaps = new Map([
    [
      "student_primary",
      {
        username_key: "student_primary",
        ist_date: "2026-12-06",
        username_display: "student_primary",
        distinct_count: 5,
        target: 3,
        status: "Completed",
        fetch_status: "ok",
        is_incomplete: false,
        error_message: null,
        solved_problems: [],
        last_updated_ist: "2026-12-06T10:00:00+05:30",
        last_attempt_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
    [
      "student_alt",
      {
        username_key: "student_alt",
        ist_date: "2026-12-06",
        username_display: "student_alt",
        distinct_count: 2,
        target: 3,
        status: "Pending",
        fetch_status: "ok",
        is_incomplete: false,
        error_message: null,
        solved_problems: [],
        last_updated_ist: "2026-12-06T10:00:00+05:30",
        last_attempt_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
  ]);

  const contests = new Map([
    [
      "student_primary",
      {
        username_key: "student_primary",
        fetched: true,
        rated: true,
        rating: 1434,
        global_ranking: 400000,
        total_participants: 894850,
        top_percentage: 45,
        attended_contests: 3,
        badge: null,
        last_updated_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
    [
      "student_alt",
      {
        username_key: "student_alt",
        fetched: true,
        rated: true,
        rating: 1741,
        global_ranking: 101000,
        total_participants: 894850,
        top_percentage: 11.4,
        attended_contests: 5,
        badge: null,
        last_updated_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
  ]);

  const bestDaily = pickBestSnapshot(member, snaps);
  assert.equal(bestDaily.username, "student_primary");
  assert.equal(bestDaily.snapshot?.distinct_count, 5);

  const bestContest = pickBestContestProfile(member, contests);
  assert.equal(bestContest.username, "student_alt");
  assert.equal(bestContest.profile?.rating, 1741);
});

test("buildRecentContestLeaderboards ranks 1st, 2nd per contest with best-of-two IDs", () => {
  const cohort = [
    { name: "Alice", username: "alice1", alt_usernames: ["alice2"] },
    { name: "Bob", username: "bob1" },
  ];
  const contestMap = new Map([
    [
      "alice1",
      {
        username_key: "alice1",
        fetched: true,
        rated: true,
        rating: 1600,
        global_ranking: 100000,
        total_participants: 800000,
        top_percentage: 12,
        attended_contests: 5,
        badge: null,
        recent_contests: [
          {
            title: "Weekly Contest 530",
            start_time: 1795998600,
            ranking: 2500,
            problems_solved: 2,
            total_problems: 4,
            finish_time_seconds: 3100,
            rating: 1600,
            trend: "UP",
          },
        ],
        last_updated_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
    [
      "alice2",
      {
        username_key: "alice2",
        fetched: true,
        rated: true,
        rating: 1900,
        global_ranking: 20000,
        total_participants: 800000,
        top_percentage: 2.5,
        attended_contests: 8,
        badge: "Knight",
        recent_contests: [
          {
            title: "Weekly Contest 530",
            start_time: 1795998600,
            ranking: 420,
            problems_solved: 4,
            total_problems: 4,
            finish_time_seconds: 2400,
            rating: 1900,
            trend: "UP",
          },
        ],
        last_updated_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
    [
      "bob1",
      {
        username_key: "bob1",
        fetched: true,
        rated: true,
        rating: 1850,
        global_ranking: 35000,
        total_participants: 800000,
        top_percentage: 4.1,
        attended_contests: 10,
        badge: null,
        recent_contests: [
          {
            title: "Weekly Contest 530",
            start_time: 1795998600,
            ranking: 800,
            problems_solved: 3,
            total_problems: 4,
            finish_time_seconds: 2900,
            rating: 1850,
            trend: "UP",
          },
        ],
        last_updated_ist: "2026-12-06T10:00:00+05:30",
      },
    ],
  ]);

  const boards = buildRecentContestLeaderboards(cohort, contestMap, 6);
  assert.equal(boards.length, 1);
  assert.equal(boards[0].title, "Weekly Contest 530");
  assert.equal(boards[0].total_cohort, 2);
  assert.equal(boards[0].attended_count, 2);
  assert.equal(boards[0].not_attended.length, 0);
  assert.equal(boards[0].entries[0].cohort_rank, 1);
  assert.equal(boards[0].entries[0].name, "Alice");
  assert.equal(boards[0].entries[0].username, "alice2");
  assert.equal(boards[0].entries[0].global_rank, 420);
  assert.equal(boards[0].entries[1].cohort_rank, 2);
  assert.equal(boards[0].entries[1].name, "Bob");
});

test("buildRecentContestLeaderboards calculates live provisional standings for just-finished contest", () => {
  const start = 1796524200;
  const pastContests = [
    {
      title: "Weekly Contest 531",
      title_slug: "weekly-contest-531",
      start_time: start,
      duration: 5400,
      questions: [
        { title: "Q1", title_slug: "q1", credit: 3 },
        { title: "Q2", title_slug: "q2", credit: 5 },
        { title: "Q3", title_slug: "q3", credit: 5 },
        { title: "Q4", title_slug: "q4", credit: 6 },
      ],
    },
  ];
  const cohort = [
    { name: "Alice", username: "u1" },
    { name: "Bob", username: "s1", alt_usernames: ["s2"] },
    { name: "Carol", username: "m1" },
  ];
  const acByKey = new Map([
    [
      "u1",
      {
        a1: { submission_id: "a1", title: "Q1", title_slug: "q1", timestamp_utc: start + 100, ist_date: "2026-12-06", ist_time: "08:01:40" },
        a2: { submission_id: "a2", title: "Q2", title_slug: "q2", timestamp_utc: start + 600, ist_date: "2026-12-06", ist_time: "08:10:00" },
      },
    ],
    [
      "s1",
      {
        b1: { submission_id: "b1", title: "Q1", title_slug: "q1", timestamp_utc: start + 300, ist_date: "2026-12-06", ist_time: "08:05:00" },
      },
    ],
    [
      "s2",
      {
        c1: { submission_id: "c1", title: "Q1", title_slug: "q1", timestamp_utc: start + 200, ist_date: "2026-12-06", ist_time: "08:03:20" },
        c2: { submission_id: "c2", title: "Q4", title_slug: "q4", timestamp_utc: start + 1200, ist_date: "2026-12-06", ist_time: "08:20:00" },
      },
    ],
    [
      "m1",
      {
        d1: { submission_id: "d1", title: "Q1", title_slug: "q1", timestamp_utc: start + 150, ist_date: "2026-12-06", ist_time: "08:02:30" },
        d2: { submission_id: "d2", title: "Q2", title_slug: "q2", timestamp_utc: start + 500, ist_date: "2026-12-06", ist_time: "08:08:20" },
      },
    ],
  ]);
  const allByKey = new Map([
    [
      "m1",
      {
        w1: { submission_id: "w1", title_slug: "q2", status_display: "Wrong Answer", timestamp_utc: start + 400 },
      },
    ],
  ]);

  const boards = buildRecentContestLeaderboards(cohort, new Map(), 6, pastContests, acByKey, allByKey);
  assert.equal(boards.length, 1);
  assert.equal(boards[0].title, "Weekly Contest 531");
  assert.equal(boards[0].is_provisional, true);
  // Bob (s2: Q1+Q4 = 9 pts) beats Alice (8 pts, 600s) beats Carol (8 pts, 500s + 300s penalty = 800s)
  assert.equal(boards[0].entries[0].name, "Bob");
  assert.equal(boards[0].entries[0].score, 9);
  assert.equal(boards[0].entries[1].name, "Alice");
  assert.equal(boards[0].entries[1].finish_time_seconds, 600);
  assert.equal(boards[0].entries[2].name, "Carol");
  assert.equal(boards[0].entries[2].penalties, 1);
  assert.equal(boards[0].entries[2].finish_time_seconds, 800);
});

test("IST date boundaries match UTC+05:30 midnight", () => {
  const beforeMidnightUtc = Math.floor(Date.parse("2026-12-04T18:29:59Z") / 1000);
  const atMidnightUtc = Math.floor(Date.parse("2026-12-04T18:30:00Z") / 1000);

  assert.equal(utcSecondsToIstDateStr(beforeMidnightUtc), "2026-12-04");
  assert.equal(utcSecondsToIstDateStr(atMidnightUtc), "2026-12-05");

  const bounds = getIstDayBoundsUtc("2026-12-05");
  assert.equal(bounds.startUtc, atMidnightUtc);
  assert.equal(bounds.endUtc - bounds.startUtc, 86400);
});

test("LeetCode daily cycle resets at 00:00 UTC (05:30 AM IST)", () => {
  const beforeResetUtc = Math.floor(Date.parse("2026-12-04T23:59:59Z") / 1000);
  const atResetUtc = Math.floor(Date.parse("2026-12-05T00:00:00Z") / 1000);

  assert.equal(utcSecondsToLeetCodeDateStr(beforeResetUtc), "2026-12-04");
  assert.equal(utcSecondsToLeetCodeDateStr(atResetUtc), "2026-12-05");

  const bounds = getLeetCodeDayBoundsUtc("2026-12-05");
  assert.equal(bounds.startUtc, atResetUtc);
  assert.equal(bounds.endUtc - bounds.startUtc, 86400);
});

test("LeetCode GraphQL client handles valid and invalid users", async () => {
  const valid = await fetchUserSubmissions("lee215");
  assert.equal(valid.ok, true);
  assert.equal(valid.canonical_username, "lee215");
  assert.ok(Array.isArray(valid.recent_ac_submissions));

  const invalid = await fetchUserSubmissions("this_user_does_not_exist_999888777");
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error_type, "invalid_user");
});

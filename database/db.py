"""SQLite database operations for the LeetCode Daily Progress Tracker."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from utils.date_utils import get_ist_now, get_ist_today_str

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "participants.db"


class Database:
    """Encapsulates all SQLite persistence operations."""

    def __init__(self, db_path: Path | str = DEFAULT_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=15)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS participants (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT NOT NULL,
                    username_key TEXT NOT NULL UNIQUE,
                    added_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS submissions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username_key TEXT NOT NULL,
                    submission_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    title_slug TEXT NOT NULL,
                    timestamp_utc INTEGER NOT NULL,
                    ist_date TEXT NOT NULL,
                    ist_time TEXT NOT NULL,
                    UNIQUE(username_key, submission_id)
                );

                CREATE INDEX IF NOT EXISTS idx_submissions_user_date
                    ON submissions(username_key, ist_date);

                CREATE TABLE IF NOT EXISTS daily_snapshots (
                    username_key TEXT NOT NULL,
                    ist_date TEXT NOT NULL,
                    username_display TEXT NOT NULL,
                    distinct_count INTEGER,
                    target INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    fetch_status TEXT NOT NULL,
                    is_incomplete INTEGER NOT NULL DEFAULT 0,
                    error_message TEXT,
                    solved_problems_json TEXT,
                    last_updated_ist TEXT,
                    last_attempt_ist TEXT NOT NULL,
                    PRIMARY KEY (username_key, ist_date)
                );
                """
            )
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('daily_target', '3')"
            )

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------
    def get_setting(self, key: str, default: str | None = None) -> str | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT value FROM settings WHERE key = ?", (key,)
            ).fetchone()
            return row["value"] if row else default

    def set_setting(self, key: str, value: str) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO settings (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (key, value),
            )

    def get_daily_target(self) -> int:
        raw = self.get_setting("daily_target", "3")
        try:
            val = int(raw or "3")
            return max(1, val)
        except ValueError:
            return 3

    def set_daily_target(self, target: int) -> None:
        self.set_setting("daily_target", str(max(1, int(target))))

    def get_last_global_refresh(self) -> str | None:
        return self.get_setting("last_global_refresh_ist")

    def set_last_global_refresh(self, iso_ts: str | None = None) -> None:
        ts = iso_ts or get_ist_now().isoformat()
        self.set_setting("last_global_refresh_ist", ts)

    # ------------------------------------------------------------------
    # Participants
    # ------------------------------------------------------------------
    def add_participant(self, username: str) -> tuple[bool, str]:
        cleaned = username.strip()
        if not cleaned:
            return False, "Username cannot be empty."
        key = cleaned.lower()
        now_iso = get_ist_now().isoformat()

        with self._connect() as conn:
            existing = conn.execute(
                "SELECT username FROM participants WHERE username_key = ?", (key,)
            ).fetchone()
            if existing:
                return False, f"Duplicate username '{cleaned}' (already registered as '{existing['username']}')."
            conn.execute(
                "INSERT INTO participants (username, username_key, added_at) VALUES (?, ?, ?)",
                (cleaned, key, now_iso),
            )
        return True, f"Added '{cleaned}'."

    def add_participants_bulk(self, usernames: list[str]) -> dict:
        added: list[str] = []
        duplicates: list[str] = []
        invalid: list[str] = []
        seen_in_batch: set[str] = set()

        with self._connect() as conn:
            existing_rows = conn.execute("SELECT username_key FROM participants").fetchall()
            existing_keys = {r["username_key"] for r in existing_rows}
            now_iso = get_ist_now().isoformat()

            for raw in usernames:
                cleaned = raw.strip()
                if not cleaned:
                    continue
                if any(ch.isspace() for ch in cleaned) or len(cleaned) > 64:
                    invalid.append(cleaned)
                    continue
                key = cleaned.lower()
                if key in existing_keys or key in seen_in_batch:
                    duplicates.append(cleaned)
                    continue
                seen_in_batch.add(key)
                conn.execute(
                    "INSERT INTO participants (username, username_key, added_at) VALUES (?, ?, ?)",
                    (cleaned, key, now_iso),
                )
                added.append(cleaned)

        return {"added": added, "duplicates": duplicates, "invalid": invalid}

    def list_participants(self) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id, username, username_key, added_at FROM participants ORDER BY LOWER(username) ASC"
            ).fetchall()
            return [dict(r) for r in rows]

    def update_participant_canonical_username(self, username_key: str, canonical: str) -> None:
        with self._connect() as conn:
            conn.execute(
                "UPDATE participants SET username = ? WHERE username_key = ?",
                (canonical, username_key),
            )

    def remove_participant(self, username_key: str) -> bool:
        key = username_key.strip().lower()
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM participants WHERE username_key = ?", (key,))
            return cur.rowcount > 0

    def remove_participants_bulk(self, username_keys: list[str]) -> int:
        keys = [k.strip().lower() for k in username_keys if k.strip()]
        if not keys:
            return 0
        placeholders = ",".join("?" for _ in keys)
        with self._connect() as conn:
            cur = conn.execute(
                f"DELETE FROM participants WHERE username_key IN ({placeholders})", keys
            )
            return cur.rowcount

    # ------------------------------------------------------------------
    # Submissions & Daily Snapshots
    # ------------------------------------------------------------------
    def upsert_submissions(self, username_key: str, submissions: list[dict]) -> int:
        """Persist accepted submissions, avoiding duplicates across refreshes."""
        if not submissions:
            return 0
        key = username_key.strip().lower()
        inserted = 0
        with self._connect() as conn:
            for sub in submissions:
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO submissions (
                        username_key, submission_id, title, title_slug,
                        timestamp_utc, ist_date, ist_time
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        key,
                        str(sub["submission_id"]),
                        sub["title"],
                        sub["title_slug"],
                        int(sub["timestamp_utc"]),
                        sub["ist_date"],
                        sub["ist_time"],
                    ),
                )
                inserted += cur.rowcount
        return inserted

    def get_submissions_for_user_date(self, username_key: str, ist_date: str) -> list[dict]:
        key = username_key.strip().lower()
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT submission_id, title, title_slug, timestamp_utc, ist_date, ist_time
                FROM submissions
                WHERE username_key = ? AND ist_date = ?
                ORDER BY timestamp_utc DESC
                """,
                (key, ist_date),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_user_daily_history(self, username_key: str, limit: int = 30) -> list[dict]:
        key = username_key.strip().lower()
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT *
                FROM daily_snapshots
                WHERE username_key = ?
                ORDER BY ist_date DESC
                LIMIT ?
                """,
                (key, limit),
            ).fetchall()
            result = []
            for r in rows:
                d = dict(r)
                d["solved_problems"] = json.loads(d.get("solved_problems_json") or "[]")
                d["is_incomplete"] = bool(d.get("is_incomplete"))
                result.append(d)
            return result

    def get_snapshot(self, username_key: str, ist_date: str) -> dict | None:
        key = username_key.strip().lower()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM daily_snapshots WHERE username_key = ? AND ist_date = ?",
                (key, ist_date),
            ).fetchone()
            if not row:
                return None
            d = dict(row)
            d["solved_problems"] = json.loads(d.get("solved_problems_json") or "[]")
            d["is_incomplete"] = bool(d.get("is_incomplete"))
            return d

    def save_successful_snapshot(
        self,
        username_key: str,
        username_display: str,
        ist_date: str,
        distinct_count: int,
        target: int,
        status: str,
        is_incomplete: bool,
        solved_problems: list[dict],
        error_message: str | None = None,
    ) -> None:
        key = username_key.strip().lower()
        now_iso = get_ist_now().isoformat()
        fetch_status = "incomplete" if is_incomplete else "ok"
        solved_json = json.dumps(solved_problems)

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO daily_snapshots (
                    username_key, ist_date, username_display, distinct_count,
                    target, status, fetch_status, is_incomplete, error_message,
                    solved_problems_json, last_updated_ist, last_attempt_ist
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(username_key, ist_date) DO UPDATE SET
                    username_display = excluded.username_display,
                    distinct_count = excluded.distinct_count,
                    target = excluded.target,
                    status = excluded.status,
                    fetch_status = excluded.fetch_status,
                    is_incomplete = excluded.is_incomplete,
                    error_message = excluded.error_message,
                    solved_problems_json = excluded.solved_problems_json,
                    last_updated_ist = excluded.last_updated_ist,
                    last_attempt_ist = excluded.last_attempt_ist
                """,
                (
                    key,
                    ist_date,
                    username_display,
                    distinct_count,
                    target,
                    status,
                    fetch_status,
                    1 if is_incomplete else 0,
                    error_message,
                    solved_json,
                    now_iso,
                    now_iso,
                ),
            )

    def record_failed_fetch(
        self,
        username_key: str,
        username_display: str,
        ist_date: str,
        target: int,
        fetch_status: str,
        error_message: str,
    ) -> bool:
        """Record a failed API fetch WITHOUT overwriting valid cached data.

        Returns True if valid cached data was preserved, False if marked Data Unavailable.
        """
        key = username_key.strip().lower()
        now_iso = get_ist_now().isoformat()

        with self._connect() as conn:
            existing = conn.execute(
                """
                SELECT fetch_status, distinct_count, last_updated_ist
                FROM daily_snapshots
                WHERE username_key = ? AND ist_date = ?
                """,
                (key, ist_date),
            ).fetchone()

            if existing and existing["distinct_count"] is not None and existing["fetch_status"] in ("ok", "incomplete"):
                preserved_msg = (
                    f"Latest refresh failed ({error_message}); showing cached data from "
                    f"{existing['last_updated_ist']}."
                )
                conn.execute(
                    """
                    UPDATE daily_snapshots
                    SET error_message = ?, last_attempt_ist = ?
                    WHERE username_key = ? AND ist_date = ?
                    """,
                    (preserved_msg, now_iso, key, ist_date),
                )
                return True

            conn.execute(
                """
                INSERT INTO daily_snapshots (
                    username_key, ist_date, username_display, distinct_count,
                    target, status, fetch_status, is_incomplete, error_message,
                    solved_problems_json, last_updated_ist, last_attempt_ist
                ) VALUES (?, ?, ?, NULL, ?, 'Data Unavailable', ?, 0, ?, '[]', NULL, ?)
                ON CONFLICT(username_key, ist_date) DO UPDATE SET
                    username_display = excluded.username_display,
                    distinct_count = NULL,
                    target = excluded.target,
                    status = 'Data Unavailable',
                    fetch_status = excluded.fetch_status,
                    is_incomplete = 0,
                    error_message = excluded.error_message,
                    solved_problems_json = '[]',
                    last_updated_ist = NULL,
                    last_attempt_ist = excluded.last_attempt_ist
                """,
                (key, ist_date, username_display, target, fetch_status, error_message, now_iso),
            )
            return False

    def get_available_snapshot_dates(self) -> list[str]:
        today = get_ist_today_str()
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT DISTINCT ist_date FROM daily_snapshots ORDER BY ist_date DESC"
            ).fetchall()
            dates = [r["ist_date"] for r in rows]
        if today not in dates:
            dates.insert(0, today)
        return dates

    def get_snapshots_for_date(self, ist_date: str) -> dict[str, dict]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM daily_snapshots WHERE ist_date = ?", (ist_date,)
            ).fetchall()
            out: dict[str, dict] = {}
            for r in rows:
                d = dict(r)
                d["solved_problems"] = json.loads(d.get("solved_problems_json") or "[]")
                d["is_incomplete"] = bool(d.get("is_incomplete"))
                out[d["username_key"]] = d
            return out

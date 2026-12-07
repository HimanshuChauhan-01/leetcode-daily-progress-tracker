"""LeetCode GraphQL API client with validation, retries, and error classification."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

import requests

from utils.date_utils import get_ist_now

LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql"
RECENT_AC_LIMIT = 20

USER_PROGRESS_QUERY = """
query userDailyProgress($username: String!, $limit: Int!, $year: Int) {
  matchedUser(username: $username) {
    username
    profile {
      realName
      ranking
    }
    userCalendar(year: $year) {
      streak
      totalActiveDays
      submissionCalendar
    }
  }
  recentAcSubmissionList(username: $username, limit: $limit) {
    id
    title
    titleSlug
    timestamp
  }
}
""".strip()


@dataclass
class FetchUserResult:
    """Structured result from querying a user's recent accepted submissions."""

    ok: bool
    requested_username: str
    canonical_username: str
    recent_ac_submissions: list[dict[str, Any]] = field(default_factory=list)
    submission_calendar: dict[str, int] = field(default_factory=dict)
    streak: int | None = None
    total_active_days: int | None = None
    ranking: int | None = None
    api_limit_hit: bool = False
    error_type: str | None = None  # 'invalid_user', 'rate_limit', 'network', 'api_error'
    error_message: str | None = None


class LeetCodeClient:
    """HTTP client for LeetCode's public GraphQL API."""

    def __init__(
        self,
        endpoint: str = LEETCODE_GRAPHQL_URL,
        timeout_seconds: float = 15.0,
        max_retries: int = 2,
        backoff_base_seconds: float = 1.5,
    ) -> None:
        self.endpoint = endpoint
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries
        self.backoff_base_seconds = backoff_base_seconds
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/128.0.0.0 Safari/537.36"
                ),
                "Referer": "https://leetcode.com/",
                "Origin": "https://leetcode.com",
            }
        )

    def fetch_user_submissions(
        self,
        username: str,
        year: int | None = None,
    ) -> FetchUserResult:
        """Fetch recent accepted submissions and profile calendar for a LeetCode username."""
        cleaned = username.strip()
        if not cleaned:
            return FetchUserResult(
                ok=False,
                requested_username=username,
                canonical_username="",
                error_type="invalid_user",
                error_message="Username is empty.",
            )

        target_year = year or get_ist_now().year
        payload = {
            "query": USER_PROGRESS_QUERY,
            "variables": {
                "username": cleaned,
                "limit": RECENT_AC_LIMIT,
                "year": target_year,
            },
        }

        last_error_type = "network"
        last_error_message = "Unknown error"

        for attempt in range(self.max_retries + 1):
            try:
                resp = self.session.post(
                    self.endpoint,
                    json=payload,
                    timeout=self.timeout_seconds,
                )
            except requests.exceptions.Timeout:
                last_error_type = "network"
                last_error_message = f"Request timed out after {self.timeout_seconds:.0f}s."
                if attempt < self.max_retries:
                    time.sleep(self.backoff_base_seconds * (2**attempt))
                    continue
                return FetchUserResult(
                    ok=False,
                    requested_username=cleaned,
                    canonical_username=cleaned,
                    error_type=last_error_type,
                    error_message=last_error_message,
                )
            except requests.exceptions.RequestException as exc:
                last_error_type = "network"
                last_error_message = f"Network error: {exc}"
                if attempt < self.max_retries:
                    time.sleep(self.backoff_base_seconds * (2**attempt))
                    continue
                return FetchUserResult(
                    ok=False,
                    requested_username=cleaned,
                    canonical_username=cleaned,
                    error_type=last_error_type,
                    error_message=last_error_message,
                )

            if resp.status_code == 429:
                retry_after = resp.headers.get("Retry-After")
                wait_sec = self.backoff_base_seconds * (2**attempt)
                if retry_after and retry_after.isdigit():
                    wait_sec = min(float(retry_after), 10.0)
                last_error_type = "rate_limit"
                last_error_message = "Rate limited by LeetCode API (HTTP 429)."
                if attempt < self.max_retries:
                    time.sleep(wait_sec)
                    continue
                return FetchUserResult(
                    ok=False,
                    requested_username=cleaned,
                    canonical_username=cleaned,
                    error_type=last_error_type,
                    error_message=last_error_message,
                )

            if resp.status_code >= 500:
                last_error_type = "api_error"
                last_error_message = f"LeetCode server error (HTTP {resp.status_code})."
                if attempt < self.max_retries:
                    time.sleep(self.backoff_base_seconds * (2**attempt))
                    continue
                return FetchUserResult(
                    ok=False,
                    requested_username=cleaned,
                    canonical_username=cleaned,
                    error_type=last_error_type,
                    error_message=last_error_message,
                )

            if resp.status_code != 200:
                return FetchUserResult(
                    ok=False,
                    requested_username=cleaned,
                    canonical_username=cleaned,
                    error_type="api_error",
                    error_message=f"Unexpected HTTP status {resp.status_code}.",
                )

            try:
                body = resp.json()
            except ValueError:
                return FetchUserResult(
                    ok=False,
                    requested_username=cleaned,
                    canonical_username=cleaned,
                    error_type="api_error",
                    error_message="Malformed JSON response from LeetCode API.",
                )

            return self._parse_graphql_response(cleaned, body)

        return FetchUserResult(
            ok=False,
            requested_username=cleaned,
            canonical_username=cleaned,
            error_type=last_error_type,
            error_message=last_error_message,
        )

    def _parse_graphql_response(
        self, requested_username: str, body: dict[str, Any]
    ) -> FetchUserResult:
        errors = body.get("errors") or []
        data = body.get("data") or {}
        matched_user = data.get("matchedUser")

        if matched_user is None:
            err_msg = "; ".join(
                str(e.get("message", "")) for e in errors if e.get("message")
            )
            if "does not exist" in err_msg.lower() or not errors:
                return FetchUserResult(
                    ok=False,
                    requested_username=requested_username,
                    canonical_username=requested_username,
                    error_type="invalid_user",
                    error_message=f"LeetCode user '{requested_username}' does not exist.",
                )
            return FetchUserResult(
                ok=False,
                requested_username=requested_username,
                canonical_username=requested_username,
                error_type="api_error",
                error_message=err_msg or "GraphQL query returned no user data.",
            )

        canonical = matched_user.get("username") or requested_username
        profile = matched_user.get("profile") or {}
        calendar = matched_user.get("userCalendar") or {}

        raw_cal = calendar.get("submissionCalendar") or "{}"
        try:
            parsed_cal = json.loads(raw_cal) if isinstance(raw_cal, str) else dict(raw_cal)
        except (ValueError, TypeError):
            parsed_cal = {}

        raw_ac = data.get("recentAcSubmissionList")
        if raw_ac is None:
            return FetchUserResult(
                ok=False,
                requested_username=requested_username,
                canonical_username=canonical,
                error_type="api_error",
                error_message="recentAcSubmissionList was null in API response.",
            )

        normalized_subs: list[dict[str, Any]] = []
        for item in raw_ac:
            sub_id = item.get("id")
            title = item.get("title")
            slug = item.get("titleSlug")
            ts_raw = item.get("timestamp")
            if not (sub_id and title and slug and ts_raw is not None):
                continue
            try:
                ts_int = int(ts_raw)
            except (ValueError, TypeError):
                continue
            normalized_subs.append(
                {
                    "submission_id": str(sub_id),
                    "title": str(title),
                    "title_slug": str(slug),
                    "timestamp_utc": ts_int,
                }
            )

        return FetchUserResult(
            ok=True,
            requested_username=requested_username,
            canonical_username=canonical,
            recent_ac_submissions=normalized_subs,
            submission_calendar={str(k): int(v) for k, v in parsed_cal.items()},
            streak=calendar.get("streak"),
            total_active_days=calendar.get("totalActiveDays"),
            ranking=profile.get("ranking"),
            api_limit_hit=len(normalized_subs) >= RECENT_AC_LIMIT,
        )

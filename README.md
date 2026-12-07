# LeetCode Daily Progress Tracker

A Python & Streamlit web application to monitor daily LeetCode coding practice across a student or developer cohort using the live LeetCode GraphQL API, `Asia/Kolkata` (IST) daily cutoffs, SQLite persistence, interactive Plotly analytics, and CSV reporting.

## Features

- **Participant Management**: Add LeetCode usernames manually, bulk-import from CSV (with automatic case-insensitive deduplication), view all registered members, and remove individuals or batches.
- **IST Daily Submission Tracking**: Fetches accepted submissions from `https://leetcode.com/graphql`, converts UTC timestamps to `Asia/Kolkata` (IST), deduplicates multiple accepted submissions for the same problem (`titleSlug`), and links directly to each solved question.
- **Configurable Daily Target**: Defaults to `3` distinct questions per day and can be changed anytime in the sidebar (persisted in SQLite).
- **Resilient Status & Cache Handling**:
  - Distinguishes **Completed** (`>= target`), **Pending** (`< target`), and **Data Unavailable** (API errors, rate limits, or invalid usernames — never counted as `0`).
  - Failed refreshes **never overwrite** valid cached progress already stored for the day.
- **Interactive Dashboard & Charts**:
  - KPI cards for Total Participants, Completed, Pending, and Overall Completion Percentage.
  - Searchable, filterable (`All` / `Completed` / `Pending` / `Data Unavailable`), sortable progress table with green/red status badges and clickable solved problem chips.
  - Plotly charts: Completed vs Pending donut chart, `0 / 1 / 2 / 3+` solve distribution, and individual progress bars with target threshold line.
- **Individual Progress & Historical Snapshots**: Inspect a user's solved questions today, manually refresh a single participant, and view stored daily history across dates.
- **CSV Reports**: Export Complete, Completed-only, and Pending-only CSV reports stamped with the IST report date and generation timestamp.

## Project Structure

```text
.
├── app.py                     # Main Streamlit application & 4-page UI
├── requirements.txt           # Python dependencies
├── sample_participants.csv    # Example cohort usernames CSV
├── README.md
├── .streamlit/
│   └── config.toml            # Light-mode Streamlit theme configuration
├── data/
│   └── participants.db        # SQLite database (auto-created at runtime)
├── database/
│   └── db.py                  # SQLite schema & persistence layer
├── services/
│   ├── leetcode_api.py        # LeetCode GraphQL HTTP client & retry/error handling
│   └── progress_service.py    # IST aggregation, deduplication & snapshot service
├── components/
│   ├── metrics.py             # Custom CSS & KPI cards
│   ├── charts.py              # Plotly visualizations
│   └── tables.py              # Searchable/sortable participant progress table
├── utils/
│   ├── date_utils.py          # Asia/Kolkata (IST) date/time utilities
│   └── export_utils.py        # CSV report builder
└── tests/
    └── test_tracker.py        # Automated unit & integration tests
```

## Installation & Running Locally

1. **Create and activate a virtual environment** (recommended, Python 3.11+):
   ```bash
   python -m venv .venv
   # Windows PowerShell:
   .venv\Scripts\Activate.ps1
   # macOS / Linux:
   source .venv/bin/activate
   ```

2. **Install dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

3. **Run the Streamlit application**:
   ```bash
   streamlit run app.py
   ```

4. **Using the app**:
   - Open the **Participants** page to add usernames manually, upload a CSV (or click **Load Bundled Sample CSV**).
   - Click **Refresh All** on the **Dashboard** or sidebar to fetch live LeetCode data.

## LeetCode API Limitations & Reliability Strategy

1. **20-Submission Public Cap (No Offset Pagination)**:
   - LeetCode's public unauthenticated GraphQL query `recentAcSubmissionList(username, limit)` is hard-capped by LeetCode's servers at **20** accepted submissions, even when a higher `limit` is requested.
   - The paginated `submissionList(offset, limit)` query only works for an authenticated user's *own* submissions and returns `null` for public/other users.
2. **Mitigation Implemented**:
   - **Incremental SQLite Accumulation**: Every fetched accepted submission is persisted in `submissions` keyed by `(username_key, submission_id)`. Periodic refreshes during the day accumulate earlier solves even if a participant exceeds 20 accepted submissions total.
   - **Explicit Incomplete Flagging**: If a single API fetch returns all 20/20 accepted submissions within today's IST window (`oldest_timestamp >= IST midnight`), the participant is flagged with a **20+ Cap** indicator so administrators know earlier solves that day may have been truncated.
3. **Rate Limiting & Failure Isolation**:
   - Configurable inter-request delay (default `0.4s`), 30-second cooldown cache to skip redundant calls, and automatic exponential backoff on HTTP `429` / `5xx` responses.
   - Failed API calls never overwrite existing valid daily snapshots and never report `0` solved when data could not be retrieved.

## Running Tests

```bash
python -m unittest discover -s tests -v
```

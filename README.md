# LeetCode & Codeforces Cohort Tracker

A unified **Next.js (App Router) + React + TypeScript** web application tracking daily LeetCode & Codeforces problem solving and recent contest cohort standings, backed by **Upstash Redis** and deployed on **Vercel**.

## Structure

```text
src/
├── app/
│   ├── api/
│   │   ├── state/route.ts       # GET cohort state (Upstash Redis + Runtime Cache)
│   │   ├── refresh/route.ts     # POST live refresh for one participant (LC + CF)
│   │   └── sync-cron/route.ts   # Scheduled 15m sync handler (Vercel Schedules)
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx                 # SSR dashboard entry
├── components/                  # React UI & SVG charts
├── lib/                         # LeetCode/Codeforces clients, store & cron logic
└── types/                       # Shared TypeScript interfaces
tests-web/
└── backend.test.mjs             # Unit tests
```

## Scripts

- `npm run dev` — Start Next.js development server (`http://localhost:3000`)
- `npm run build` — Production build (`next build`)
- `npm run start` — Serve production build (`next start`)
- `npm run typecheck` — Run `tsc --noEmit`
- `npm test` — Run backend/cohort unit tests

## Environment Variables

- `COHORT_CSV_B64` (or local `sample_participants.csv`) — `Name,ID,AltID,CF` CSV
- `KV_REST_API_URL` & `KV_REST_API_TOKEN` — Upstash Redis REST credentials
- `GSHEETS_WEBHOOK_URL` *(optional)* — Google Sheets sync webhook

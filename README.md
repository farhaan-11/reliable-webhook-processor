# Reliable Webhook Processor

A small service that takes webhook events and processes them in the background. It makes sure every event is processed exactly once, even if a worker crashes mid-way.

## Quick start

You need Docker Desktop running.

```powershell
docker compose up --build
```

Once all five services are up, open these:

- Ops page: http://localhost:3000
- Backend API: http://localhost:3001
- Postgres: localhost:5432 (user `postgres`, password `postgres`, database `webhooks`)

The ops page shows every event, its state, and its attempt history. Use it to see the system working.

## Architecture

The project has four parts:

- **Backend API** (NestJS) — takes webhook POSTs and saves them to Postgres.
- **Two worker containers** — same backend image, different `WORKER_ID`. They poll the database, pick up events, and run the handler.
- **Postgres** — the only shared state. Three tables: `events` (one row per webhook), `processed_orders` (one row per successful event), `event_attempts` (one row per try, for history).
- **Frontend** (Next.js) — a single ops page to see events and retry failed ones.

Happy path for one event:

```
POST /webhooks
      |
      v
events row (state = pending)
      |
      v
worker picks the row (SELECT ... FOR UPDATE SKIP LOCKED, sets a lease)
      |
      v
handler runs (reads simulate, inserts into processed_orders on success)
      |
      v
events row (state = succeeded, lease cleared)
```

Two important ideas:

- **Lease** — when a worker picks a row, it writes its id and a deadline in `locked_until`. If the worker crashes, another worker sees the deadline has passed and picks the row up again.
- **One pending state** — a row that failed and is waiting for retry goes back to `pending` with a bumped `next_attempt_at`. No separate "retry-wait" state. Workers just poll for `state = 'pending' AND next_attempt_at <= now()`.

## Libraries

| Library | Why I picked it |
|---|---|
| NestJS | Backend framework. Good DI, and the same code is shared between the API and the worker (two entry points: `main.ts` and `worker.ts`). |
| Next.js (App Router) | Frontend framework. Server component fetches data, small client parts handle clicks. |
| pg (node-postgres) | Raw SQL client. No ORM — `SELECT ... FOR UPDATE SKIP LOCKED` is a Postgres feature, easier to write directly. |
| class-validator | Validates the webhook body via decorators on the DTO. Comes with NestJS. |
| Vitest | Test framework. NestJS CLI ships with it, so no extra setup. |

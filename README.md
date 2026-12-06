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

## Correctness guarantees

- **No duplicate events saved** — `events.event_id` is the primary key, and I use `INSERT ... ON CONFLICT DO NOTHING`. Two POSTs with the same id can't both make a row.
- **No duplicate business action** — `processed_orders.event_id` is also a primary key. SKIP LOCKED (below) stops two workers from picking the same row in the first place. But even if two workers somehow run the same event (for example, a slow handler that runs past its lease), only one `processed_orders` row can land. The second insert hits the PK, and the handler catches that error.
- **Two workers never pick the same row in the normal case** — the claim query is `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1`. If one worker is already holding a row lock, the other just skips that row.
- **Crash recovery is safe** — every claim writes `locked_until = now() + 30s`. On the next tick, any worker looks for `state = 'processing' AND locked_until < now()` and picks the row up again. The `processed_orders` PK stops a second row even if the crash happened right after the insert went through.

## Known limitations

- **Long `slow:N` runs past the lease** — if `simulate=slow:60` runs longer than the 30s lease, another worker picks the row up and runs the handler again. The second insert hits the PK, so nothing breaks, but worker CPU is wasted.
- **No fencing check in `markSuccess` / `markFailure`** — in the case above, the original worker wakes up and blindly updates the `events` row. The state can flip around a bit before settling. The PK on `processed_orders` still keeps us to one business action. A proper check would add `WHERE locked_by = $workerId` to those updates; I left it for later.
- **`last_error` is not cleared on success** — I left this on purpose. The ops page then shows that the event was flaky before, even once it eventually succeeded. The per-attempt detail is in `event_attempts` if you need more.
- **Ops page does not auto-refresh** — the Refresh button runs a fresh server fetch, but there is no polling. After a manual retry, wait a few seconds for the worker tick, then click Refresh.
- **Tests wipe the DB** — `npm test` runs `TRUNCATE` on all three tables in `beforeEach`. If you want demo data in the ops page, run the tests first, then re-send the demo webhooks.
- **Retry logic has no unit test** — demo scenarios 2 and 3 cover it end-to-end. A unit test would have to wait for the 2^n backoff ticks, which is slow and flaky.
- **Burst 500 scenario not shipped** — a stretch goal, skipped for time.

## Decisions

- **Workers use Postgres, not Redis or a queue** — one less moving part. `SELECT ... FOR UPDATE SKIP LOCKED` behaves like a queue, and this project is small.
- **Raw SQL, no ORM** — full control over the claim query, and easy to read and explain in an interview.
- **One `pending` state for both fresh and retry-wait rows** — the difference is just `next_attempt_at <= now()`. Fewer states to keep in my head.
- **I store the event body as `type TEXT` + `payload JSONB`** — I can filter on `type` and put an index on it, while the shape of the payload can change without a schema change.
- **One event per worker tick** — if a worker crashes, only one event is in progress at that moment. Picking a batch would lose more if a worker crashes.
- **`max_attempts` lives on the row, not in env** — a manual retry can hand the row a fresh budget without a service restart.
- **Fencing guard left for later** — I know there is a gap in `markSuccess` / `markFailure`. The PK on `processed_orders` keeps correctness safe, and I did not want to add a lease-renewal pattern just to tidy state.

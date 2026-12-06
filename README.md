# Reliable Webhook Processor

A small service that takes webhook events and processes them in the background. It makes sure every event is processed exactly once, even if a worker crashes mid-way.

## Quick start

You need Docker Desktop running.

```bash
docker compose up --build
```

Once all five services are up, open these:

- Ops page: http://localhost:3000
- Backend API: http://localhost:3001
- Postgres: localhost:5432 (user `postgres`, password `postgres`, database `webhooks`)

Shell commands in this README are bash. On Windows, run them in Git Bash or WSL.

## Architecture

The project has four parts:

- **Backend API** (NestJS) — takes webhook POSTs and saves them to Postgres.
- **Two worker containers** — same backend image, different `WORKER_ID`. They poll the database, pick up events, and run the handler.
- **Postgres** — the only shared state. Three tables: `events` (one row per webhook), `processed_orders` (one row per successful event), `event_attempts` (one row per try, for history).
- **Frontend** (Next.js) — a single ops page to see events and retry failed ones.

Happy path for one event: a POST creates an `events` row in state `pending`. A worker claims it with `SELECT ... FOR UPDATE SKIP LOCKED` and writes a lease (`locked_until = now() + 30s`). The handler runs — on success it inserts into `processed_orders` and the row moves to `succeeded`.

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
- **No duplicate business action** — `processed_orders.event_id` is also a primary key. Even if two workers somehow run the same event (for example, a slow handler that runs past its lease), only one `processed_orders` row can land. The second insert hits the PK, and the handler catches that error.
- **Two workers never pick the same row in the normal case** — the claim query is `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1`. If one worker is already holding a row lock, the other just skips that row.
- **Crash recovery is safe** — every claim writes `locked_until = now() + 30s`. On the next tick, any worker looks for `state = 'processing' AND locked_until < now()` and picks the row up again. The `processed_orders` PK stops a second row even if the crash happened right after the insert went through. A crash counts as a failed attempt, so an event that keeps crashing workers still ends `permanently_failed`.

## Known limitations

- **`slow:N` longer than the 30s lease** — another worker reclaims the event and runs the handler again while the first is still going. The `processed_orders` PK keeps it to one row, but worker time is wasted. `markSuccess` / `markFailure` also have no fencing check (`WHERE locked_by = $workerId`), so the event's state can flip before it settles.
- **`fail_then_succeed:N` with N at or above `MAX_ATTEMPTS`** — e.g. `fail_then_succeed:100` uses up all 5 attempts and ends `permanently_failed`. Each manual retry adds 5 more attempts.
- **A killed worker stays down** — `restart: unless-stopped` restarts a crashed process, but Docker treats `docker kill` as a manual stop. Run `docker compose start <worker>` to bring it back.
- **`last_error` is kept after success** — on purpose, so the ops page shows the event was flaky. Per-attempt detail is in `event_attempts`.
- **Ops page does not auto-refresh** — click Refresh to see new state. Times are shown in UTC.
- **Tests wipe the DB** — each test runs `TRUNCATE` on all three tables.
- **Retry logic has no unit test** — demo scenarios 2 and 3 cover it end-to-end; a unit test would have to wait out the 2^n backoff.

## Decisions

- **Workers use Postgres, not Redis or a queue** — one less moving part. `SELECT ... FOR UPDATE SKIP LOCKED` behaves like a queue, and this project is small.
- **Raw SQL, no ORM** — full control over the claim query, and easy to read and explain in an interview.
- **One `pending` state for both fresh and retry-wait rows** — the difference is just `next_attempt_at <= now()`. Fewer states to keep in my head.
- **I store the event body as `type TEXT` + `payload JSONB`** — I can filter on `type` and put an index on it, while the shape of the payload can change without a schema change.
- **One event per worker tick** — if a worker crashes, only one event is in progress at that moment. A worker only sleeps `POLL_INTERVAL_MS` when it finds nothing to do, so a backlog drains without a pause between events.
- **Retry limit comes from the `MAX_ATTEMPTS` env (default 5) and is copied onto each row** — the API writes it into `events.max_attempts` on insert and on manual retry, and workers read it from the row.
- **Fencing guard left for later** — the PK on `processed_orders` keeps correctness safe, and I did not want to add a lease-renewal pattern just to tidy state.

## Demo scenarios

Open the ops page at http://localhost:3000 to watch each scenario: state, attempts, errors and history. Run these two helpers once from the repo root, then one scenario at a time.

```bash
post() { curl -sS -w " %{http_code}\n" -X POST http://localhost:3001/webhooks -H "Content-Type: application/json" -d "$1"; }
q() { docker compose exec postgres psql -U postgres -d webhooks -c "$1"; }
```

### 1. Duplicate event

Send the same event 10 times at once. All 10 get `202`, and `processed_orders` has exactly one row for it.

```bash
for i in $(seq 10); do post '{"eventId":"evt_demo_dup","type":"order.created","data":{"orderId":"ORD-D1","customerId":"CUS-1","simulate":"ok"}}' & done; wait
sleep 3; q "SELECT count(*) FROM processed_orders WHERE event_id='evt_demo_dup';"   # 1
```

### 2. Temporary failure

Fails twice, succeeds on the third try. After ~15s the state is `succeeded` with 3 attempts.

```bash
post '{"eventId":"evt_demo_temp","type":"payment.received","data":{"orderId":"ORD-D2","customerId":"CUS-2","simulate":"fail_then_succeed:2"}}'
```

### 3. Permanent failure

Fails every attempt. After ~45s (5 attempts with exponential backoff) the state is `permanently_failed`. Click **Retry** on the ops page to give it a fresh budget — attempt numbers keep growing (Stretch #8).

```bash
post '{"eventId":"evt_demo_perm","type":"order.cancelled","data":{"orderId":"ORD-D3","customerId":"CUS-3","simulate":"always_fail"}}'
```

### 4. Parallel processing

Three slow events sent at once. Both `worker-1` and `worker-2` show up in the attempt rows.

```bash
for i in 1 2 3; do post '{"eventId":"evt_demo_par'$i'","type":"shipment.updated","data":{"orderId":"ORD-P'$i'","customerId":"CUS-1","simulate":"slow:5"}}' & done; wait
```

### 5. Worker crash

Send a slow event, kill the worker that claimed it, then wait ~60s. The other worker reclaims it once the 30s lease runs out. The event ends `succeeded` with 2 attempts (attempt 1 shows `worker crashed (lease expired)`) and one `processed_orders` row. If `locked_by` is empty, no worker has picked it yet — run that query again.

```bash
post '{"eventId":"evt_demo_crash","type":"inventory.changed","data":{"orderId":"ORD-D5","customerId":"CUS-7","simulate":"slow:20"}}'
sleep 3; q "SELECT locked_by FROM events WHERE event_id='evt_demo_crash';"
docker compose kill worker-2   # use whatever locked_by showed
sleep 60; q "SELECT count(*) FROM processed_orders WHERE event_id='evt_demo_crash';"   # 1
docker compose start worker-2
```

### 6. Burst (stretch)

Send 500 events at once. The API keeps answering `202`, and every event reaches `succeeded` in about 15 seconds.

```bash
for i in $(seq 500); do post '{"eventId":"evt_burst_'$i'","type":"order.created","data":{"orderId":"ORD-B'$i'","customerId":"CUS-B"}}' > /dev/null & done; wait
sleep 15; q "SELECT state, count(*) FROM events WHERE event_id LIKE 'evt_burst_%' GROUP BY state;"
```

## What I'd do next

In priority order, if I had more time:

- **Add the fencing guard** to `markSuccess` / `markFailure` — a `WHERE locked_by = $workerId` on those updates closes the `slow:N` > lease gap I already know about. Safety first.
- **A retry unit test on the worker service** with time injected so the 2^n backoff waits don't make it slow and flaky. This is the biggest untested piece of the system.
- **Claim a small batch per tick** — quick events already drain fast, but a slow handler holds its worker for the whole run. A few rows per tick, run in parallel, would raise throughput without more containers.
- **Basic health and metrics** — a `/health` endpoint, and simple counters per worker for events claimed, succeeded, failed, and reclaimed.
- **Alerting** — trigger when the `permanently_failed` count jumps, or a lease has been stuck for too long.

Safety gap first, then the missing test, then scale, then visibility, then alerts.

## Tests

Three test files live next to the source under `backend/src/`. All use Vitest.

- `db/db.spec.ts` — the pool connects and all three tables exist. Sanity check.
- `controllers/events.controller.spec.ts` — ten parallel POSTs with the same `eventId` end with one `events` row; two sequential POSTs with different payloads end with the first payload winning. Covers duplicate protection at the HTTP layer.
- `services/handler.service.spec.ts` — calling the handler twice for the same event ends with one `processed_orders` row, not two. Covers duplicate protection at the processing layer, and Req 6's rule that recovery must not produce a second row even if the crash happened after the insert went through.

To run them (needs Node 24 on the host and the Postgres container up via `docker compose up -d postgres`):

```bash
cd backend
npm ci
DATABASE_URL=postgres://postgres:postgres@localhost:5432/webhooks npm test
```

Each test starts with `TRUNCATE` on all three tables, so running tests wipes any demo rows.

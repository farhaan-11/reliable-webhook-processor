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
- **Crash recovery is safe** — every claim writes `locked_until = now() + 30s`. On the next tick, any worker looks for `state = 'processing' AND locked_until < now()` and picks the row up again. The `processed_orders` PK stops a second row even if the crash happened right after the insert went through. A crash counts as a failed attempt, so it uses up the retry budget too and an event that keeps crashing workers still ends `permanently_failed`.

## Known limitations

- **Long `slow:N` runs past the lease** — if `simulate=slow:60` runs longer than the 30s lease, another worker picks the row up and runs the handler again. The second insert hits the PK, so nothing breaks, but worker CPU is wasted.
- **No fencing check in `markSuccess` / `markFailure`** — in the case above, the original worker wakes up and blindly updates the `events` row. The state can flip around a bit before settling. The PK on `processed_orders` still keeps us to one business action. A proper check would add `WHERE locked_by = $workerId` to those updates; I left it for later.
- **`last_error` is not cleared on success** — I left this on purpose. The ops page then shows that the event was flaky before, even once it eventually succeeded. The per-attempt detail is in `event_attempts` if you need more.
- **Ops page does not auto-refresh** — the Refresh button runs a fresh server fetch, but there is no polling. After a manual retry, wait a few seconds for the worker tick, then click Refresh.
- **Tests wipe the DB** — `npm test` runs `TRUNCATE` on all three tables in `beforeEach`.
- **Retry logic has no unit test** — demo scenarios 2 and 3 cover it end-to-end. A unit test would have to wait for the 2^n backoff ticks, which is slow and flaky.
- **`fail_then_succeed:N` with N at or above `MAX_ATTEMPTS`** — for example `fail_then_succeed:100` uses up all 5 attempts and ends `permanently_failed`. A manual retry continues from attempt 6, so it would need many retries to reach the success attempt.
- **A killed worker stays down** — `restart: unless-stopped` brings a worker back after the process itself crashes, but Docker treats `docker kill` as a manual stop. Reclaim still works with one worker; run `docker compose start <worker>` to bring it back.
- **Times on the ops page are UTC** — they are not converted to the browser's timezone.

## Decisions

- **Workers use Postgres, not Redis or a queue** — one less moving part. `SELECT ... FOR UPDATE SKIP LOCKED` behaves like a queue, and this project is small.
- **Raw SQL, no ORM** — full control over the claim query, and easy to read and explain in an interview.
- **One `pending` state for both fresh and retry-wait rows** — the difference is just `next_attempt_at <= now()`. Fewer states to keep in my head.
- **I store the event body as `type TEXT` + `payload JSONB`** — I can filter on `type` and put an index on it, while the shape of the payload can change without a schema change.
- **One event per worker tick** — if a worker crashes, only one event is in progress at that moment. Picking a batch would lose more if a worker crashes. A worker only sleeps `POLL_INTERVAL_MS` when it finds nothing to do, so a backlog drains without a pause between events.
- **Retry limit comes from the `MAX_ATTEMPTS` env (default 5) and is copied onto each row** — the API writes it into `events.max_attempts` on insert and on manual retry. Workers read the budget from the row, so an event keeps the budget it started with even if the env changes.
- **Fencing guard left for later** — I know there is a gap in `markSuccess` / `markFailure`. The PK on `processed_orders` keeps correctness safe, and I did not want to add a lease-renewal pattern just to tidy state.

## Demo scenarios

The ops page at http://localhost:3000 shows every event's state, attempts, errors and history — open it and use it to verify each scenario below. Each POST goes to the backend on port 3001.

### 1. Duplicate event

Send the same event 10 times at once. All 10 get `202`, and `processed_orders` has exactly one row for it.

```powershell
$b = '{"eventId":"evt_demo_dup","type":"order.created","data":{"orderId":"ORD-D1","customerId":"CUS-1","simulate":"ok"}}'
Add-Type -AssemblyName System.Net.Http
$client = New-Object System.Net.Http.HttpClient
$posts = 1..10 | ForEach-Object { $client.PostAsync("http://localhost:3001/webhooks", (New-Object System.Net.Http.StringContent($b, [Text.Encoding]::UTF8, "application/json"))) }
[Threading.Tasks.Task]::WaitAll($posts)
$posts | ForEach-Object { [int]$_.Result.StatusCode }   # ten 202s

Start-Sleep -Seconds 3
docker compose exec postgres psql -U postgres -d webhooks -c "SELECT count(*) FROM processed_orders WHERE event_id='evt_demo_dup';"   # 1
```

### 2. Temporary failure

Fails twice, succeeds on the third try. After ~15s the state is `succeeded` with 3 attempts.

```powershell
$b = '{"eventId":"evt_demo_temp","type":"payment.received","data":{"orderId":"ORD-D2","customerId":"CUS-2","simulate":"fail_then_succeed:2"}}'
Invoke-WebRequest -Uri "http://localhost:3001/webhooks" -Method Post -Body $b -ContentType "application/json" -UseBasicParsing
```

### 3. Permanent failure

Fails every attempt. After ~45s (5 attempts with exponential backoff) the state is `permanently_failed`.

```powershell
$b = '{"eventId":"evt_demo_perm","type":"order.cancelled","data":{"orderId":"ORD-D3","customerId":"CUS-3","simulate":"always_fail"}}'
Invoke-WebRequest -Uri "http://localhost:3001/webhooks" -Method Post -Body $b -ContentType "application/json" -UseBasicParsing
```

Click **Retry** on the ops page to give the event a fresh budget — attempt numbers keep growing (Stretch #8).

### 4. Parallel processing

Three slow events sent at once. Both `worker-1` and `worker-2` show up in the attempt rows.

```powershell
$e1 = '{"eventId":"evt_demo_par1","type":"order.created","data":{"orderId":"ORD-P1","customerId":"CUS-1","simulate":"slow:5"}}'
$e2 = '{"eventId":"evt_demo_par2","type":"shipment.updated","data":{"orderId":"ORD-P2","customerId":"CUS-2","simulate":"slow:5"}}'
$e3 = '{"eventId":"evt_demo_par3","type":"refund.issued","data":{"orderId":"ORD-P3","customerId":"CUS-3","simulate":"slow:5"}}'
Invoke-WebRequest -Uri "http://localhost:3001/webhooks" -Method Post -Body $e1 -ContentType "application/json" -UseBasicParsing
Invoke-WebRequest -Uri "http://localhost:3001/webhooks" -Method Post -Body $e2 -ContentType "application/json" -UseBasicParsing
Invoke-WebRequest -Uri "http://localhost:3001/webhooks" -Method Post -Body $e3 -ContentType "application/json" -UseBasicParsing
```

### 5. Worker crash

Send a slow event, find which worker claimed it, kill that worker, then wait ~60s. The other worker reclaims it once the 30s lease runs out. The event ends with `state=succeeded`, `attempt_count=2`, and one `processed_orders` row. Attempt 1 shows `worker crashed (lease expired)` in the history.

```powershell
$b = '{"eventId":"evt_demo_crash","type":"inventory.changed","data":{"orderId":"ORD-D5","customerId":"CUS-7","simulate":"slow:20"}}'
Invoke-WebRequest -Uri "http://localhost:3001/webhooks" -Method Post -Body $b -ContentType "application/json" -UseBasicParsing

Start-Sleep -Seconds 3
docker compose exec postgres psql -U postgres -d webhooks -c "SELECT locked_by FROM events WHERE event_id='evt_demo_crash';"
docker compose kill worker-2  # replace with whatever locked_by showed

Start-Sleep -Seconds 60
docker compose exec postgres psql -U postgres -d webhooks -c "SELECT count(*) FROM processed_orders WHERE event_id='evt_demo_crash';"   # 1
docker compose start worker-2  # a killed container stays down until you start it
```

### 6. Burst (stretch)

Send 500 events at once. The API keeps answering `202` straight away, and every event reaches `succeeded` in about 15 seconds.

```powershell
Add-Type -AssemblyName System.Net.Http
$client = New-Object System.Net.Http.HttpClient
$posts = 1..500 | ForEach-Object {
  $b = '{"eventId":"evt_burst_' + $_ + '","type":"order.created","data":{"orderId":"ORD-B' + $_ + '","customerId":"CUS-B"}}'
  $client.PostAsync("http://localhost:3001/webhooks", (New-Object System.Net.Http.StringContent($b, [Text.Encoding]::UTF8, "application/json")))
}
[Threading.Tasks.Task]::WaitAll($posts)

Start-Sleep -Seconds 15
docker compose exec postgres psql -U postgres -d webhooks -c "SELECT state, count(*) FROM events WHERE event_id LIKE 'evt_burst_%' GROUP BY state;"
```

## What I'd do next

In priority order, if I had more time:

- **Add the fencing guard** to `markSuccess` / `markFailure` — a `WHERE locked_by = $workerId` on those updates closes the `slow:N` > lease gap I already know about. Safety first.
- **A retry unit test on the worker service** with time injected so the 2^n backoff waits don't make it slow and flaky. This is the biggest untested piece of the system.
- **Claim a small batch per tick** — 500 quick events finish in about 15s now, but slow handlers still hold a worker for the whole run. Claiming a few rows per tick and running them in parallel would raise throughput without adding containers.
- **Basic health and metrics** — a `/health` endpoint, and simple counters per worker for events claimed, succeeded, failed, and reclaimed.
- **Alerting** — trigger when the `permanently_failed` count jumps, or a lease has been stuck for too long.

Safety gap first, then the missing test, then scale, then visibility, then alerts.

## Tests

Three test files live next to the source under `backend/src/`. All use Vitest.

- `db/db.spec.ts` — the pool connects and all three tables exist. Sanity check.
- `controllers/events.controller.spec.ts` — ten parallel POSTs with the same `eventId` end with one `events` row; two sequential POSTs with different payloads end with the first payload winning. Covers duplicate protection at the HTTP layer.
- `services/handler.service.spec.ts` — calling the handler twice for the same event ends with one `processed_orders` row, not two. Covers duplicate protection at the processing layer, and Req 6's rule that recovery must not produce a second row even if the crash happened after the insert went through.

To run them:

```powershell
$env:DATABASE_URL="postgres://postgres:postgres@localhost:5432/webhooks"
cd backend
npm test
```

Two things to know:

- The Postgres container needs to be up (`docker compose up -d postgres`).
- Each `beforeEach` runs `TRUNCATE` on all three tables, so running tests wipes any demo rows. Re-send the demo if you want them back.

-- events: I save every webhook here when it arrives.
-- Workers later pick rows from this table and process them.
CREATE TABLE events (
  -- the id the webhook sent; this is also my duplicate guard
  event_id TEXT PRIMARY KEY,

  -- the event type, e.g. order.created
  type TEXT NOT NULL,

  -- raw "data" object from the webhook, kept as JSON so its shape can change
  payload JSONB NOT NULL,

  -- where this event is in its lifecycle
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'processing', 'succeeded', 'permanently_failed')),

  -- how many times a worker has tried this event
  attempt_count INT NOT NULL DEFAULT 0,

  -- retry budget for this row; the API fills it from MAX_ATTEMPTS on insert and manual retry
  max_attempts INT NOT NULL DEFAULT 5,

  -- the earliest time a worker is allowed to pick this row
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- the most recent error message, for the ops page
  last_error TEXT,

  -- which worker is holding this row right now; NULL when free
  locked_by TEXT,

  -- when the current lease expires; another worker can reclaim after this
  locked_until TIMESTAMPTZ,

  -- when I first saved this event
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- I update this myself on every change
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- I only index pending rows because workers only poll those.
-- Finished rows (succeeded / permanently_failed) will be the majority at scale.
CREATE INDEX events_pending_idx ON events (next_attempt_at) WHERE state = 'pending';


-- processed_orders: the record of real work done.
-- Exactly one row per successful event. This is what the assessment counts.
CREATE TABLE processed_orders (
  -- the order that was processed
  order_id TEXT NOT NULL,

  -- same event can never write twice; also links back to the event row
  event_id TEXT NOT NULL PRIMARY KEY REFERENCES events(event_id),

  -- when the worker finished processing
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- event_attempts: one row per processing attempt.
-- I insert it when the worker starts and update it when the attempt finishes.
-- If the worker crashes mid-attempt, the reclaiming worker closes the row as a failure.
CREATE TABLE event_attempts (
  -- synthetic id, easier to reference in queries than a composite key
  id BIGSERIAL PRIMARY KEY,

  -- links back to the event; cascade so history goes with it if ever deleted
  event_id TEXT NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,

  -- cumulative counter across all retries, including manual ones (never resets)
  attempt_number INT NOT NULL,

  -- which worker ran this attempt
  worker_id TEXT NOT NULL,

  -- when the worker claimed the row
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- NULL while in progress; set when the attempt ends or when a crashed attempt is reclaimed
  finished_at TIMESTAMPTZ,

  -- filled in at the end of the attempt
  result TEXT CHECK (result IN ('success', 'failure')),

  -- error message if this attempt failed
  error TEXT,

  -- guard against accidentally writing two rows for the same attempt
  UNIQUE (event_id, attempt_number)
);

-- I fetch all attempts for one event on the ops page, so I index that lookup.
CREATE INDEX event_attempts_event_id_idx ON event_attempts (event_id);

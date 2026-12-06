import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/database.module.js';
import { HandlerService } from './handler.service.js';

type ClaimedEvent = {
  eventId: string;
  orderId: string;
  simulate?: string;
  // attemptNumber is cumulative across all retries; I use it to identify the event_attempts row.
  attemptNumber: number;
  // attemptCount is the current cycle's budget usage; manual retry resets it so my retry limit works.
  attemptCount: number;
  maxAttempts: number;
};

@Injectable()
export class WorkerService {
  private readonly log = new Logger('Worker');
  private readonly workerId = process.env.WORKER_ID ?? 'worker-unknown';
  private readonly pollMs = Number(process.env.POLL_INTERVAL_MS ?? 1000);
  private readonly leaseMs = Number(process.env.LEASE_TIMEOUT_MS ?? 30000);
  private running = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly handler: HandlerService,
  ) {}

  // runs the poll loop until stop() flips the flag.
  async start(): Promise<void> {
    this.running = true;
    this.log.log(`${this.workerId} started, polling every ${this.pollMs}ms`);

    while (this.running) {
      // I only sleep when there was nothing to do, so a backlog drains without a 1s gap per event.
      let didWork = false;
      try {
        didWork = await this.tick();
      } catch (err: any) {
        this.log.error(`tick failed: ${err.message}`);
      }
      if (!didWork) {
        await new Promise((r) => setTimeout(r, this.pollMs));
      }
    }

    this.log.log(`${this.workerId} stopped`);
  }

  stop(): void {
    this.running = false;
  }

  // one tick: reclaim any stuck event, then claim, run handler, mark succeeded or failed.
  // Returns true when an event was claimed.
  private async tick(): Promise<boolean> {
    await this.reclaim();
    const claimed = await this.claim();
    if (!claimed) return false;

    this.log.log(`claimed ${claimed.eventId} (attempt ${claimed.attemptNumber})`);

    try {
      await this.handler.run(claimed);
      await this.markSuccess(claimed);
    } catch (err: any) {
      await this.markFailure(claimed, err);
    }
    return true;
  }

  // transaction A: lock one pending row, mark processing, open attempt row.
  private async claim(): Promise<ClaimedEvent | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const picked = await client.query(
        `SELECT e.event_id, e.payload, e.attempt_count, e.max_attempts,
                COALESCE((SELECT MAX(ea.attempt_number)
                          FROM event_attempts ea
                          WHERE ea.event_id = e.event_id), 0) AS last_attempt_number
         FROM events e
         WHERE e.state = 'pending' AND e.next_attempt_at <= now()
         ORDER BY e.next_attempt_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
      );

      if (picked.rowCount === 0) {
        await client.query('ROLLBACK');
        return null;
      }

      const row = picked.rows[0];
      // attemptCount = cycle budget (resets on manual retry).
      // attemptNumber = cumulative counter from event_attempts (never resets).
      const attemptCount = row.attempt_count + 1;
      const attemptNumber = row.last_attempt_number + 1;
      const lockedUntil = new Date(Date.now() + this.leaseMs);

      await client.query(
        `UPDATE events
         SET state = 'processing',
             locked_by = $1,
             locked_until = $2,
             attempt_count = $3,
             updated_at = now()
         WHERE event_id = $4`,
        [this.workerId, lockedUntil, attemptCount, row.event_id],
      );

      await client.query(
        `INSERT INTO event_attempts (event_id, attempt_number, worker_id)
         VALUES ($1, $2, $3)`,
        [row.event_id, attemptNumber, this.workerId],
      );

      await client.query('COMMIT');

      return {
        eventId: row.event_id,
        orderId: row.payload.orderId,
        simulate: row.payload.simulate,
        attemptNumber,
        attemptCount,
        maxAttempts: row.max_attempts,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // transaction B: mark event done + close attempt row.
  private async markSuccess(e: ClaimedEvent): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `UPDATE events
         SET state = 'succeeded',
             locked_by = NULL,
             locked_until = NULL,
             updated_at = now()
         WHERE event_id = $1`,
        [e.eventId],
      );

      await client.query(
        `UPDATE event_attempts
         SET finished_at = now(),
             result = 'success'
         WHERE event_id = $1 AND attempt_number = $2`,
        [e.eventId, e.attemptNumber],
      );

      await client.query('COMMIT');
      this.log.log(`finished ${e.eventId}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // transaction C: failed attempt — retry with backoff, or give up.
  // I use attemptCount (cycle budget) here, not attemptNumber (cumulative), so manual retry gets a fresh budget.
  private async markFailure(e: ClaimedEvent, err: Error): Promise<void> {
    const isDone = e.attemptCount >= e.maxAttempts;
    const nextState = isDone ? 'permanently_failed' : 'pending';
    const backoffSec = Math.min(2 ** e.attemptCount, 60);
    const nextAttemptAt = new Date(Date.now() + backoffSec * 1000);

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `UPDATE events
         SET state = $1,
             next_attempt_at = $2,
             last_error = $3,
             locked_by = NULL,
             locked_until = NULL,
             updated_at = now()
         WHERE event_id = $4`,
        [nextState, nextAttemptAt, err.message, e.eventId],
      );

      await client.query(
        `UPDATE event_attempts
         SET finished_at = now(),
             result = 'failure',
             error = $1
         WHERE event_id = $2 AND attempt_number = $3`,
        [err.message, e.eventId, e.attemptNumber],
      );

      await client.query('COMMIT');

      if (isDone) {
        this.log.warn(`${e.eventId} permanently failed after ${e.attemptNumber} attempts`);
      } else {
        this.log.warn(`${e.eventId} failed (attempt ${e.attemptNumber}), retry in ${backoffSec}s`);
      }
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }
  }

  // transaction D: reclaim one stuck event (lease expired), release lease,
  // close its open attempt row as a crashed failure.
  private async reclaim(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const picked = await client.query(
        `SELECT event_id, attempt_count, max_attempts, locked_by, locked_until
         FROM events
         WHERE state = 'processing' AND locked_until < now()
         ORDER BY locked_until
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
      );

      if (picked.rowCount === 0) {
        await client.query('ROLLBACK');
        return;
      }

      const row = picked.rows[0];
      // A crash counts as a failed attempt, so I apply the same budget check as markFailure.
      const isDone = row.attempt_count >= row.max_attempts;
      const nextState = isDone ? 'permanently_failed' : 'pending';
      const backoffSec = Math.min(2 ** row.attempt_count, 60);
      const nextAttemptAt = new Date(Date.now() + backoffSec * 1000);
      const expiredAgoSec = Math.round(
        (Date.now() - new Date(row.locked_until).getTime()) / 1000,
      );
      const errMsg = 'worker crashed (lease expired)';

      await client.query(
        `UPDATE events
         SET state = $1,
             locked_by = NULL,
             locked_until = NULL,
             next_attempt_at = $2,
             last_error = $3,
             updated_at = now()
         WHERE event_id = $4`,
        [nextState, nextAttemptAt, errMsg, row.event_id],
      );

      await client.query(
        `UPDATE event_attempts
         SET finished_at = now(),
             result = 'failure',
             error = $1
         WHERE event_id = $2 AND finished_at IS NULL`,
        [errMsg, row.event_id],
      );

      await client.query('COMMIT');

      if (isDone) {
        this.log.warn(
          `reclaimed ${row.event_id} from ${row.locked_by} (lease expired ${expiredAgoSec}s ago), permanently failed after ${row.attempt_count} attempts`,
        );
      } else {
        this.log.warn(
          `reclaimed ${row.event_id} from ${row.locked_by} (lease expired ${expiredAgoSec}s ago), retry in ${backoffSec}s`,
        );
      }
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }
  }
}

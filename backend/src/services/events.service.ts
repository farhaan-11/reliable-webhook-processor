import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/database.module.js';
import { WebhookDto } from '../dto/webhook.dto.js';
import { ListEventsDto } from '../dto/list-events.dto.js';

// I describe one row of the events list for the ops page.
export interface EventListItem {
  eventId: string;
  type: string;
  state: string;
  attemptCount: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: Date;
}

// I describe the full paginated response.
export interface EventListResponse {
  events: EventListItem[];
  total: number;
  page: number;
  limit: number;
}

// I describe one row of the attempt history for an event.
export interface EventAttempt {
  attemptNumber: number;
  workerId: string;
  startedAt: Date;
  finishedAt: Date | null;
  result: 'success' | 'failure' | null;
  error: string | null;
}

@Injectable()
export class EventsService {
  // I write this retry budget onto each new event and on every manual retry.
  private readonly maxAttempts = Number(process.env.MAX_ATTEMPTS ?? 5);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  // I insert the event. ON CONFLICT silently skips if this event_id already exists.
  // Returns true for a new row, false for a duplicate.
  async save({ eventId, type, data }: WebhookDto): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO events (event_id, type, payload, max_attempts)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId, type, JSON.stringify(data), this.maxAttempts],
    );

    return result.rowCount === 1;
  }

  // I fetch one page of events (newest first) plus the total count for pagination.
  // SQL aliases map snake_case columns to camelCase so the response matches the rest of the API.
  async list({ page, limit }: ListEventsDto): Promise<EventListResponse> {
    // I compute the offset from the 1-indexed page.
    const offset = (page - 1) * limit;

    // I fetch the page of events.
    const listResult = await this.pool.query(
      `SELECT event_id      AS "eventId",
              type,
              state,
              attempt_count AS "attemptCount",
              max_attempts  AS "maxAttempts",
              last_error    AS "lastError",
              created_at    AS "createdAt"
         FROM events
        ORDER BY created_at DESC
        LIMIT $1 OFFSET $2`,
      [limit, offset],
    );

    // I fetch the total so the frontend can show "X of N" and page controls.
    // COUNT(*) comes back as a string (bigint), so I parse it.
    const countResult = await this.pool.query(`SELECT COUNT(*) AS total FROM events`);
    const total = parseInt(countResult.rows[0].total, 10);

    return { events: listResult.rows, total, page, limit };
  }

  // I return the attempt history for one event, oldest attempt first.
  // Existence check is separate so "event not found" is clearly different from "no attempts yet".
  async listAttempts(eventId: string): Promise<EventAttempt[]> {
    const exists = await this.pool.query(
      `SELECT 1 FROM events WHERE event_id = $1`,
      [eventId],
    );
    if (exists.rowCount === 0) {
      throw new NotFoundException(`event ${eventId} not found`);
    }

    const result = await this.pool.query(
      `SELECT attempt_number AS "attemptNumber",
              worker_id      AS "workerId",
              started_at     AS "startedAt",
              finished_at    AS "finishedAt",
              result,
              error
         FROM event_attempts
        WHERE event_id = $1
        ORDER BY attempt_number ASC`,
      [eventId],
    );

    return result.rows;
  }

  // I reset an event back to pending so workers can pick it up again.
  // Only permanently_failed events may be retried. event_attempts rows are untouched so attempt_number stays cumulative.
  async retry(eventId: string): Promise<void> {
    // Conditional UPDATE: atomic, race-safe (no worker reclaim window between read and write).
    const updated = await this.pool.query(
      `UPDATE events
          SET state           = 'pending',
              attempt_count   = 0,
              max_attempts    = $2,
              next_attempt_at = now(),
              last_error      = NULL,
              updated_at      = now()
        WHERE event_id = $1 AND state = 'permanently_failed'`,
      [eventId, this.maxAttempts],
    );

    if (updated.rowCount === 1) return;

    // UPDATE skipped — either the event is missing or it's in the wrong state. I look up which.
    const current = await this.pool.query(
      `SELECT state FROM events WHERE event_id = $1`,
      [eventId],
    );
    if (current.rowCount === 0) {
      throw new NotFoundException(`event ${eventId} not found`);
    }
    throw new ConflictException(
      `cannot retry: event is in state ${current.rows[0].state}`,
    );
  }
}

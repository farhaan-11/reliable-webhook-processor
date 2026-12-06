import { Inject, Injectable } from '@nestjs/common';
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

@Injectable()
export class EventsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  // I insert the event. ON CONFLICT silently skips if this event_id already exists.
  // Returns true for a new row, false for a duplicate.
  async save({ eventId, type, data }: WebhookDto): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO events (event_id, type, payload)
       VALUES ($1, $2, $3)
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId, type, JSON.stringify(data)],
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
}

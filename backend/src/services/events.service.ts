import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/database.module.js';
import { WebhookDto } from '../dto/webhook.dto.js';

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
}

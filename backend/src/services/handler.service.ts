import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../db/database.module.js';

// I hold everything the handler needs for one event.
type HandlerInput = {
  eventId: string;
  orderId: string;
  simulate?: string;
  attemptNumber: number;
};

@Injectable()
export class HandlerService {
  private readonly log = new Logger('Handler');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  // I do the business action for one event.
  // Steps:
  //   - read simulate hint
  //   - maybe fail or sleep
  //   - insert processed_orders row
  async run({ eventId, orderId, simulate, attemptNumber }: HandlerInput): Promise<void> {
    const sim = simulate ?? 'ok';

    if (sim === 'always_fail') {
      throw new Error('always_fail');
    }

    if (sim.startsWith('fail_then_succeed:')) {
      const n = Number(sim.split(':')[1]);
      if (attemptNumber <= n) {
        throw new Error(`fail_then_succeed on attempt ${attemptNumber}`);
      }
    }

    if (sim.startsWith('slow:')) {
      const n = Number(sim.split(':')[1]);
      await new Promise((r) => setTimeout(r, n * 1000));
    }

    // 23505 = Postgres unique_violation. If the PK already has this event_id,
    // another worker got here first (crash recovery). I treat that as success.
    try {
      await this.pool.query(
        `INSERT INTO processed_orders (order_id, event_id)
         VALUES ($1, $2)`,
        [orderId, eventId],
      );
      this.log.log(`processed ${eventId} (order ${orderId})`);
    } catch (err: any) {
      if (err.code === '23505') {
        this.log.warn(`${eventId} already processed, skipping`);
        return;
      }
      throw err;
    }
  }
}

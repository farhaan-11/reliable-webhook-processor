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
  // Steps: read simulate, maybe fail or sleep, then insert processed_orders.
  async run(_input: HandlerInput): Promise<void> {
    // body comes in the next step
  }
}

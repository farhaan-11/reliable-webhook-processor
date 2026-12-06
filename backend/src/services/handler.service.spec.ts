import { Test } from '@nestjs/testing';
import type { Pool } from 'pg';
import { AppModule } from '../app.module.js';
import { PG_POOL } from '../db/database.module.js';
import { HandlerService } from './handler.service.js';

// Crash-recovery invariant from the PDF:
// "Recovery must not produce a second row in processed_orders, even if the crash happened after that row was written."
// I prove it by running the handler twice for the same event and asserting only one row survives.
describe('HandlerService — crash-replay safety', () => {
  let handler: HandlerService;
  let pool: Pool;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    handler = moduleRef.get(HandlerService);
    pool = moduleRef.get<Pool>(PG_POOL);
  });

  // Fresh slate before every test. CASCADE handles the FKs from processed_orders and event_attempts.
  beforeEach(async () => {
    await pool.query(
      'TRUNCATE events, processed_orders, event_attempts RESTART IDENTITY CASCADE',
    );
  });

  afterAll(async () => {
    await pool.end();
  });

  it('calling the handler twice for the same event leaves exactly one processed_orders row', async () => {
    const eventId = 'evt_crash_replay_test';
    const orderId = 'ORD-REPLAY';

    // The FK on processed_orders requires a parent events row.
    await pool.query(
      `INSERT INTO events (event_id, type, payload)
       VALUES ($1, $2, $3)`,
      [eventId, 'order.created', { orderId, customerId: 'CUS-1', simulate: 'ok' }],
    );

    // First run: this is the "happy path" insert into processed_orders.
    await handler.run({ eventId, orderId, simulate: 'ok', attemptNumber: 1 });

    // Second run: simulates another worker reclaiming the event after the first worker
    // crashed mid-flight (post row-write). Handler must NOT throw — it must detect the row and return.
    await expect(
      handler.run({ eventId, orderId, simulate: 'ok', attemptNumber: 2 }),
    ).resolves.not.toThrow();

    // The invariant: exactly one row, no matter how many times the handler ran.
    const rows = await pool.query(
      'SELECT 1 FROM processed_orders WHERE event_id = $1',
      [eventId],
    );
    expect(rows.rowCount).toBe(1);
  });
});

import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { AppModule } from '../app.module.js';
import { PG_POOL } from '../db/database.module.js';

// Duplicate protection at the HTTP layer.
// The PDF says: 202 for both new and duplicate, keep first payload, even when posts arrive simultaneously.
describe('POST /webhooks — duplicate protection', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();

    // I mirror main.ts so validation runs the same way as in production.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

    await app.init();
    pool = app.get<Pool>(PG_POOL);
  });

  // Fresh slate before every test. CASCADE handles the FKs from processed_orders and event_attempts.
  beforeEach(async () => {
    await pool.query(
      'TRUNCATE events, processed_orders, event_attempts RESTART IDENTITY CASCADE',
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('10 parallel POSTs with the same eventId: all 202 and only one row in events', async () => {
    const eventId = 'evt_concurrency_test';

    // I fire 10 near-simultaneous posts; each has a different customerId so I can also tell which payload survived.
    const posts = Array.from({ length: 10 }, (_, i) =>
      request(app.getHttpServer())
        .post('/webhooks')
        .send({
          eventId,
          type: 'order.created',
          data: {
            orderId: 'ORD-RACE',
            customerId: `CUS-${i}`,
            simulate: 'ok',
          },
        }),
    );

    const responses = await Promise.all(posts);

    // Every response must be 202, new or duplicate.
    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ status: 'accepted' });
    }

    // Only one row survives in events, no matter how many parallel posts came in.
    const rows = await pool.query(
      'SELECT event_id FROM events WHERE event_id = $1',
      [eventId],
    );
    expect(rows.rowCount).toBe(1);
  });

  it('two sequential POSTs with different payloads: first payload wins', async () => {
    const eventId = 'evt_first_wins_test';

    // First post lands and persists.
    const first = await request(app.getHttpServer())
      .post('/webhooks')
      .send({
        eventId,
        type: 'order.created',
        data: {
          orderId: 'ORD-FIRST',
          customerId: 'CUS-FIRST',
          simulate: 'ok',
        },
      });

    // Second post with the SAME eventId but a different payload must be ignored.
    const second = await request(app.getHttpServer())
      .post('/webhooks')
      .send({
        eventId,
        type: 'order.created',
        data: {
          orderId: 'ORD-SECOND',
          customerId: 'CUS-SECOND',
          simulate: 'ok',
        },
      });

    expect(first.status).toBe(202);
    expect(second.status).toBe(202);

    // The stored payload must match the first post; the second was silently dropped.
    const rows = await pool.query(
      'SELECT payload FROM events WHERE event_id = $1',
      [eventId],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0].payload.orderId).toBe('ORD-FIRST');
    expect(rows.rows[0].payload.customerId).toBe('CUS-FIRST');
  });
});

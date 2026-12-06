import { Test } from '@nestjs/testing';
import type { Pool } from 'pg';
import { DatabaseModule, PG_POOL } from './database.module.js';

// Sanity: boot the DatabaseModule, grab the pool, hit postgres,
// confirm our 3 tables are there. If this passes, real tests can trust the plumbing.
describe('db plumbing', () => {
  let pool: Pool;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule],
    }).compile();
    pool = moduleRef.get<Pool>(PG_POOL);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('pool connects and all 3 tables exist', async () => {
    const result = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    const names = result.rows.map((r) => r.tablename);

    expect(names).toContain('events');
    expect(names).toContain('processed_orders');
    expect(names).toContain('event_attempts');
  });
});

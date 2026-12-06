import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';

// I use this string to register the pool and to inject it later.
export const PG_POOL = 'PG_POOL';

// I build the pool from DATABASE_URL and attach an error handler
// so idle-connection errors never crash the process.
const pgPoolProvider = {
  provide: PG_POOL,
  useFactory: (): Pool => {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
    });

    pool.on('error', (err) => {
      console.error('Postgres pool error:', err);
    });

    return pool;
  },
};

@Global()
@Module({
  providers: [pgPoolProvider],
  exports: [PG_POOL],
})
export class DatabaseModule {}

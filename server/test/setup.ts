// Imported first by every test file, before anything reads the environment:
// an in-memory database, quick password hashing and a platform owner to sign in as.
// Every value is set before the first await below: other modules (env.ts) may be read
// while this one waits.
process.env.NODE_ENV = 'test';
process.env.BCRYPT_ROUNDS = '4';
// The practice delay on every request (middleware/latency.ts) only slows tests down.
process.env.DISABLE_LATENCY = 'true';
process.env.DATABASE_URL = '';
process.env.PLATFORM_ADMIN_EMAIL = 'owner@platform.test';
process.env.PLATFORM_ADMIN_PASSWORD = 'Owner-test-1';
process.env.REGISTER_RATE_LIMIT_MAX = '1000';
process.env.LOGIN_RATE_LIMIT_MAX = '1000';
process.env.ANALYSIS_RATE_LIMIT_MAX = '1000';

// npm run test:pg runs every file on real PostgreSQL (TEST_DATABASE_URL from .env.pg),
// one file at a time, each starting from an empty database.
if (process.env.npm_lifecycle_event === 'test:pg') {
  const url = process.env.TEST_DATABASE_URL ?? '';
  if (!url) throw new Error('test:pg needs TEST_DATABASE_URL in server/.env.pg (scripts/local-postgres.ps1 writes it).');
  if (!decodeURIComponent(new URL(url).pathname.slice(1)).endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database ending in _test: every test file empties it.');
  }
  process.env.DATABASE_URL = url;
  process.env.TEST_DATABASE_URL = '';
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await client.end();
}

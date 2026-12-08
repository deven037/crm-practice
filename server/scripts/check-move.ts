/**
 * Checks, without changing anything, that every bank still in the old records table
 * would move into the proper tables. Each bank is moved inside a transaction that is
 * then rolled back. Note: like the server, it first runs any missing migrations.
 *
 *   node --import tsx --env-file=<file with DATABASE_URL> scripts/check-move.ts
 *
 * Prints bank ids, record counts and problems only, never the connection string.
 */
import { closeDb, getDb } from '../src/pg.js';
import { moveBank } from '../src/tenancy.js';

const db = await getDb();
const { rows } = await db.query<{ id: string; n: number }>(
  `SELECT b.id, (SELECT count(*) FROM records r WHERE r.bank_id = b.id)::int AS n
     FROM banks b WHERE NOT b.data_in_tables ORDER BY b.id`,
);
let failed = 0;
for (const bank of rows) {
  try {
    const { records } = await moveBank(bank.id, undefined, { dryRun: true });
    console.log(`ok      ${bank.id}: ${records} of ${bank.n} records would move`);
  } catch (error) {
    failed++;
    console.log(`PROBLEM ${bank.id}: ${(error as Error).message}`);
  }
}
const still = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM banks WHERE data_in_tables');
console.log(`${rows.length} bank(s) checked, ${failed} with problems. Banks already moved: ${still.rows[0].n}. Nothing was changed.`);
await closeDb();
process.exit(failed ? 1 : 0);

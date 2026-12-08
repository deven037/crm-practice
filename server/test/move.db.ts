import './setup.js';
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useDemoBank } from './helpers.js';
import { getDb } from '../src/pg.js';
import { COLLECTION_NAMES } from '../src/db.js';
import { buildSeedData } from '../src/seed.js';
import { forgetBankStore, getBankStore } from '../src/tenancy.js';
import { sameRecord, firstDifference } from '../src/tables.js';

/** A bank as it was before Phase 3c: its data only in the records table. */
async function oldStyleBank(id: string, change?: (data: Record<string, any[]>) => void): Promise<Record<string, any[]>> {
  const db = await getDb();
  await db.query(
    `INSERT INTO banks (id, display_name, status, admin_email, profile, data_in_tables)
     VALUES ($1, $1, 'active', 'admin@old.test', '{}', false)`,
    [id],
  );
  const data = buildSeedData() as unknown as Record<string, any[]>;
  data.users = data.users.map((u) => ({ ...u, password: '!' }));
  change?.(data);
  let seq = 0;
  for (const name of COLLECTION_NAMES) {
    const list = data[name] ?? [];
    // records keeps list order by seq, highest first.
    for (let i = list.length - 1; i >= 0; i--) {
      await db.query('INSERT INTO records (bank_id, collection, id, data, seq) VALUES ($1, $2, $3, $4::json, $5)', [
        id, name, list[i].id, JSON.stringify(list[i]), ++seq,
      ]);
    }
  }
  return data;
}

async function flag(id: string): Promise<boolean> {
  const db = await getDb();
  return (await db.query('SELECT data_in_tables FROM banks WHERE id = $1', [id])).rows[0].data_in_tables;
}

describe('moving a bank out of the records table', () => {
  before(useDemoBank);

  it('copies every record into the tables the first time the bank loads, and keeps the order', async () => {
    const data = await oldStyleBank('bank-old');
    assert.equal(await flag('bank-old'), false);

    const loaded = await getBankStore('bank-old');
    assert.equal(await flag('bank-old'), true);
    for (const name of COLLECTION_NAMES) {
      const list = (loaded.store[name] as any).all() as any[];
      const expected = data[name] ?? [];
      assert.deepEqual(list.map((r) => r.id), expected.map((r) => r.id), `${name}: same records, same order`);
      expected.forEach((record, i) => assert.ok(sameRecord(record, list[i]), `${name} ${record.id}: ${firstDifference(record, list[i])}`));
    }

    // What comes back after a restart is read from the tables, not from records.
    const db = await getDb();
    await db.query(`UPDATE records SET data = '{"id":"gone"}' WHERE bank_id = 'bank-old'`);
    forgetBankStore('bank-old');
    const again = await getBankStore('bank-old');
    assert.equal(again.store.leads.all().length, data.leads.length);
    assert.equal(again.store.deals.all()[0].stageHistory?.length, data.deals[0].stageHistory?.length);
    const tables = await db.query(`SELECT count(*)::int AS n FROM leads WHERE bank_id = 'bank-old'`);
    assert.equal(tables.rows[0].n, data.leads.length);
  });

  it('leaves a bank as it was when a record cannot move, and says which one', async () => {
    await oldStyleBank('bank-bad', (data) => {
      data.deals[0] = { ...data.deals[0], closeDate: 'next Tuesday' };
    });
    await assert.rejects(getBankStore('bank-bad'), /closeDate.*next Tuesday/);
    assert.equal(await flag('bank-bad'), false);
    const db = await getDb();
    const leads = await db.query(`SELECT count(*)::int AS n FROM leads WHERE bank_id = 'bank-bad'`);
    assert.equal(leads.rows[0].n, 0, 'nothing half-moved');
    const records = await db.query(`SELECT count(*)::int AS n FROM records WHERE bank_id = 'bank-bad'`);
    assert.ok(records.rows[0].n > 0, 'records untouched');
  });

  it('a new bank has nothing to move', async () => {
    const db = await getDb();
    await db.query(`INSERT INTO banks (id, display_name, status, admin_email, profile) VALUES ('bank-new', 'New', 'active', 'a@new.test', '{}')`);
    const loaded = await getBankStore('bank-new');
    assert.equal(loaded.store.leads.all().length, 0);
    assert.equal(await flag('bank-new'), true);
  });
});

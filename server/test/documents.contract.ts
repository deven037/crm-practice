import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import express from 'express';
import { store } from '../src/db.js';
import { demoToken, useDemoBank } from './helpers.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { signPlatformToken, signToken } from '../src/middleware/auth.js';
import { DEMO_BANK_ID, getBank, setFileAllowance } from '../src/banks.js';
import { documentsRouter } from '../src/routes/documents.js';
import { platformRouter } from '../src/routes/platform.js';
import { readContent, resetDocumentContents } from '../src/documents.js';
import { sampleContents } from '../src/docSamples.js';
import { getBankStore } from '../src/tenancy.js';
import { DocumentItem, Role, User } from '../src/types.js';

let server: Server;
let base = '';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const PDF = Buffer.from('%PDF-1.4\n% a tiny test file\n%%EOF\n', 'latin1');

before(async () => {
  await useDemoBank();
  const bankStore = await getBankStore(DEMO_BANK_ID);
  bankStore.store.reset();
  await bankStore.flush();
  await resetDocumentContents(DEMO_BANK_ID);
  const app = express();
  app.use((req, res, next) => (req.path.startsWith('/api/platform/') ? next() : express.json()(req, res, next)));
  app.use('/api/documents', documentsRouter);
  app.use('/api/platform', platformRouter);
  app.use(errorHandler);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  const bankStore = await getBankStore(DEMO_BANK_ID);
  bankStore.store.reset();
  await bankStore.flush();
  await resetDocumentContents(DEMO_BANK_ID);
});

// Sam Sales (user-4) is a rep who manages nobody; Riya Rep (user-2) leads the Sales team, so she counts as a manager.
const SAM = (): string => {
  const u = store.users.get('user-4') as User;
  return signToken({ id: u.id, name: u.name, email: u.email, role: u.role }, DEMO_BANK_ID);
};
type Who = Role | 'sam';
const token = (who: Who) => (who === 'sam' ? SAM() : demoToken(who));

async function call(method: string, path: string, body?: object, who: Who = 'admin') {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${token(who)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function upload(module: string, recordId: string, name: string, bytes: Buffer, who: Who = 'admin', categoryId = '') {
  const q = new URLSearchParams({ module, recordId, name, categoryId });
  const response = await fetch(`${base}/api/documents?${q}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token(who)}`, 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  return { status: response.status, body: await response.json() };
}
async function content(id: string, who: Who = 'admin') {
  const response = await fetch(`${base}/api/documents/${id}/content?inline=1`, { headers: { Authorization: `Bearer ${token(who)}` } });
  return { status: response.status, type: response.headers.get('content-type'), csp: response.headers.get('content-security-policy'), bytes: Buffer.from(await response.arrayBuffer()) };
}
const list = (module: string, recordId: string, who: Who = 'admin') => call('GET', `/documents?module=${module}&recordId=${recordId}`, undefined, who);
const doc = (id: string) => store.documents.get(id) as DocumentItem;

describe('documents: sample files and who can open them', () => {
  it('the demo bank has sample files, including an old name-only one, and their bytes open', async () => {
    const res = await list('contacts', 'contact-1');
    assert.equal(res.status, 200);
    const names = res.body.docs.map((d: { name: string }) => d.name);
    assert.ok(names.includes('PAN card.png') && names.includes('old-cheque.png'), names.join(', '));
    assert.equal(res.body.canAdd, true);
    assert.ok(res.body.settings.categories.some((c: { name: string; restricted: boolean }) => c.name === 'Identity proof' && c.restricted));
    const old = res.body.docs.find((d: { name: string }) => d.name === 'old-cheque.png');
    assert.equal(old.nameOnly, true);
    assert.equal((await content(old.id)).status, 404);
    const pan = await content('doc-sample-1');
    assert.equal(pan.status, 200);
    assert.equal(pan.type, 'image/png');
    assert.ok(pan.bytes.equals(sampleContents().get('doc-sample-1')!));
    assert.match(pan.csp ?? '', /sandbox/);
  });

  it('a read-only person sees restricted files only as locked rows, and cannot open them', async () => {
    const res = await list('contacts', 'contact-1', 'viewer');
    const locked = res.body.docs.filter((d: { locked: boolean }) => d.locked);
    assert.deepEqual(locked.map((d: { id: string }) => d.id).sort(), ['doc-sample-1', 'doc-sample-2']);
    assert.equal(locked[0].name, undefined, 'no name on a locked row');
    assert.equal(res.body.canAdd, false);
    assert.equal((await content('doc-sample-2', 'viewer')).status, 403);
    // Files in open categories still open.
    assert.equal((await content('doc-sample-3', 'viewer')).status, 200);
  });

  it('opening a restricted file is written in its history and the audit log', async () => {
    const before = store.audit.all().length;
    assert.equal((await content('doc-sample-2', 'rep')).status, 200);
    assert.match(doc('doc-sample-2').history[0].text, /^Opened by Riya Rep/);
    assert.ok(store.audit.all().length > before);
    assert.equal(store.audit.all()[0].action, 'document.open');
    // An open category is not logged.
    await content('doc-sample-3', 'rep');
    assert.equal(doc('doc-sample-3').history.length, 0);
  });
});

describe('documents: adding files', () => {
  it('adds a file, checked by its first bytes, and gives it back unchanged', async () => {
    const res = await upload('contacts', 'contact-2', 'Address proof.pdf', PDF, 'rep', 'cat-address');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.doc.mime, 'application/pdf');
    assert.equal(res.body.doc.categoryId, 'cat-address');
    assert.equal(res.body.doc.addedByName, 'Riya Rep');
    assert.equal(res.body.doc.size, PDF.length);
    assert.ok((await content(res.body.doc.id, 'rep')).bytes.equals(PDF));
    assert.ok((await readContent(DEMO_BANK_ID, res.body.doc.id))!.equals(PDF));
  });

  it('refuses programs, files whose bytes do not match their name, and empty files', async () => {
    const exe = await upload('contacts', 'contact-2', 'statement-viewer.exe', Buffer.from('MZ\x90\x00', 'latin1'));
    assert.equal(exe.status, 422);
    assert.equal(exe.body.error.code, 'file_type');
    assert.match(exe.body.error.message, /\.exe files aren’t allowed/);
    const fake = await upload('contacts', 'contact-2', 'invoice.pdf', Buffer.from('<script>alert(1)</script>'));
    assert.equal(fake.body.error.code, 'file_type');
    const zip = await upload('contacts', 'contact-2', 'report.docx', Buffer.from('PK\x03\x04 nothing of word here', 'latin1'));
    assert.equal(zip.body.error.code, 'file_type');
    const empty = await upload('contacts', 'contact-2', 'blank.txt', Buffer.alloc(0));
    assert.equal(empty.body.error.code, 'file_empty');
    const text = await upload('contacts', 'contact-2', 'notes.txt', Buffer.from('Called the customer on Monday.\n'));
    assert.equal(text.status, 201);
  });

  it('refuses a file over the bank’s largest file size, and a kind the bank switched off', async () => {
    assert.equal((await call('PUT', '/documents/settings', { maxFileMb: 1, shrinkPhotos: true, types: ['pdf', 'jpg', 'webp'] }, 'rep')).status, 403);
    assert.equal((await call('PUT', '/documents/settings', { maxFileMb: 3, shrinkPhotos: true, types: ['pdf'] })).status, 422);
    const set = await call('PUT', '/documents/settings', { maxFileMb: 1, shrinkPhotos: false, types: ['pdf', 'jpg', 'webp'] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const big = await upload('contacts', 'contact-2', 'Full scan.pdf', Buffer.concat([PDF, Buffer.alloc(1.5 * 1024 * 1024, 32)]));
    assert.equal(big.body.error.code, 'file_too_big');
    assert.match(big.body.error.message, /The largest file allowed is 1 MB/);
    const png = await upload('contacts', 'contact-2', 'photo.png', PNG);
    assert.equal(png.body.error.code, 'file_type');
    assert.match(png.body.error.message, /doesn’t allow PNG files/);
    await call('PUT', '/documents/settings', { maxFileMb: 5, shrinkPhotos: true, types: ['pdf', 'jpg', 'png', 'webp', 'docx', 'xlsx', 'csv', 'txt'] });
  });

  it('stops uploads when the bank’s file space is full', async () => {
    store.documents.create({
      id: 'doc-filler', recordModule: 'contacts', recordId: 'contact-3', name: 'filler.pdf', size: 50 * 1024 * 1024, mime: 'application/pdf',
      categoryId: 'cat-other', addedById: 'user-1', addedByName: 'Alex Admin', nameOnly: false, deletedAt: null, deletedByName: null,
      history: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    const res = await upload('contacts', 'contact-2', 'one more.pdf', PDF);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'files_full');
    store.documents.remove('doc-filler');
  });

  it('read-only people cannot add files, and nobody adds to a record they cannot see', async () => {
    assert.equal((await upload('contacts', 'contact-2', 'x.pdf', PDF, 'viewer')).status, 403);
    assert.equal((await upload('contacts', 'contact-nope', 'x.pdf', PDF)).status, 404);
    assert.equal((await list('widgets', 'w1')).status, 422);
  });
});

describe('documents: changing, deleting and restoring', () => {
  let id = '';
  before(async () => {
    const res = await upload('products', 'product-1', 'Rate card.pdf', PDF, 'rep');
    id = res.body.doc.id;
  });

  it('renames a file and changes its category, each written in its history', async () => {
    const res = await call('PATCH', `/documents/${id}`, { name: '  Rate card 2027.pdf ', categoryId: 'cat-signed' }, 'rep');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.name, 'Rate card 2027.pdf');
    assert.equal(res.body.categoryId, 'cat-signed');
    assert.match(doc(id).history[1].text, /Renamed by Riya Rep from “Rate card.pdf”/);
    assert.match(doc(id).history[0].text, /Moved to Signed forms/);
    assert.equal((await call('PATCH', `/documents/${id}`, { name: '   ' }, 'rep')).status, 422);
    // Identity proof is not used on products.
    assert.equal((await call('PATCH', `/documents/${id}`, { categoryId: 'cat-identity' }, 'rep')).status, 422);
  });

  it('only whoever added it, the record’s owner, managers and admins change or delete a file', async () => {
    const sam = await call('DELETE', `/documents/${id}`, undefined, 'sam');
    assert.equal(sam.status, 403);
    assert.match(sam.body.error.message, /Only the person who added it/);
    const listed = await list('products', 'product-1', 'sam');
    assert.equal(listed.body.docs.find((d: { id: string }) => d.id === id).canChange, false);
    assert.equal((await call('PATCH', `/documents/${id}`, { name: 'x.pdf' }, 'viewer')).status, 403);
  });

  it('replaces a file with a new one, keeping no old copy', async () => {
    const response = await fetch(`${base}/api/documents/${id}/content?name=${encodeURIComponent('Rate card v2.pdf')}`, {
      method: 'PUT', headers: { Authorization: `Bearer ${token('rep')}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.concat([PDF, Buffer.from('v2')]),
    });
    assert.equal(response.status, 200);
    assert.equal(doc(id).name, 'Rate card v2.pdf');
    assert.match(doc(id).history[0].text, /Replaced by Riya Rep \(was “Rate card 2027.pdf”\)/);
    assert.ok((await readContent(DEMO_BANK_ID, id))!.subarray(-2).equals(Buffer.from('v2')));
  });

  it('a deleted file waits 30 days in Recently deleted, and can be restored', async () => {
    assert.equal((await call('DELETE', `/documents/${id}`, undefined, 'rep')).status, 204);
    assert.ok(!(await list('products', 'product-1')).body.docs.some((d: { id: string }) => d.id === id));
    const space = await call('GET', '/documents/space');
    const gone = space.body.deleted.find((d: { id: string }) => d.id === id);
    assert.equal(gone.daysLeft, 30);
    assert.equal(gone.recordKind, 'product');
    assert.ok(space.body.deletedBytes >= doc(id).size);
    assert.equal((await call('GET', '/documents/space', undefined, 'rep')).status, 403);
    const back = await call('POST', `/documents/${id}/restore`, undefined, 'rep');
    assert.equal(back.status, 200);
    assert.equal(doc(id).deletedAt, null);
  });

  it('removes files deleted more than 30 days ago for good, bytes and all', async () => {
    await call('DELETE', `/documents/${id}`, undefined, 'rep');
    store.documents.update(id, { deletedAt: new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString() });
    await call('GET', '/documents/space');
    assert.equal(store.documents.get(id), undefined);
    assert.equal(await readContent(DEMO_BANK_ID, id), undefined);
  });
});

describe('documents: categories', () => {
  it('checks a new category: a name, a module, and a role besides Admin when restricted', async () => {
    const base = { name: 'Valuation reports', modules: ['deals'], restricted: true, roleIds: ['role-admin'] };
    assert.equal((await call('POST', '/documents/categories', base)).body.error.code, 'category_roles');
    assert.equal((await call('POST', '/documents/categories', { ...base, name: 'identity PROOF', roleIds: ['role-rep'] })).body.error.code, 'category_name_taken');
    assert.equal((await call('POST', '/documents/categories', { ...base, modules: [] })).status, 422);
    assert.equal((await call('POST', '/documents/categories', { ...base, roleIds: ['role-rep'] }, 'rep')).status, 403);
    const made = await call('POST', '/documents/categories', { ...base, roleIds: ['role-rep'] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual(made.body.roleNames.length, 1);
    const settings = await call('GET', '/documents/settings', undefined, 'rep');
    const names = settings.body.categories.map((c: { name: string }) => c.name);
    assert.equal(names.at(-1), 'Other', 'Other stays last');
    assert.ok(names.includes('Valuation reports'));
  });

  it('deleting a category moves its files to Other; Other itself cannot change', async () => {
    const res = await upload('deals', 'deal-1', 'Valuation.pdf', PDF);
    const cat = (await call('GET', '/documents/settings')).body.categories.find((c: { name: string }) => c.name === 'Valuation reports');
    await call('PATCH', `/documents/${res.body.doc.id}`, { categoryId: cat.id });
    const del = await call('DELETE', `/documents/categories/${cat.id}`);
    assert.equal(del.body.moved, 1);
    assert.equal(doc(res.body.doc.id).categoryId, 'cat-other');
    assert.equal((await call('DELETE', '/documents/categories/cat-other')).body.error.code, 'category_fixed');
  });
});

describe('documents: file space per bank (platform console)', () => {
  const owner = () => signPlatformToken({ id: 'platform-owner', email: 'owner@platform.test', name: 'Platform owner' });
  const put = (mb: number) => fetch(`${base}/api/platform/banks/${DEMO_BANK_ID}/files`, {
    method: 'PUT', headers: { Authorization: `Bearer ${owner()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ allowanceMb: mb }),
  });

  it('lists each bank’s files and allowance, and refuses an allowance below what the bank keeps', async () => {
    const res = await fetch(`${base}/api/platform/banks`, { headers: { Authorization: `Bearer ${owner()}` } });
    const demo = (await res.json()).data.find((b: { id: string }) => b.id === DEMO_BANK_ID);
    assert.equal(demo.fileAllowanceMb, 50);
    assert.ok(demo.fileBytes > 0);
    assert.equal((await put(7)).status, 422);
    const ok = await put(25);
    assert.equal(ok.status, 200);
    assert.equal((await getBank(DEMO_BANK_ID, true))!.fileAllowanceMb, 25);
    store.documents.create({
      id: 'doc-filler-2', recordModule: 'contacts', recordId: 'contact-3', name: 'filler.pdf', size: 12 * 1024 * 1024, mime: 'application/pdf',
      categoryId: 'cat-other', addedById: 'user-1', addedByName: 'Alex Admin', nameOnly: false, deletedAt: null, deletedByName: null,
      history: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    await (await getBankStore(DEMO_BANK_ID)).flush();
    const low = await put(10);
    assert.equal(low.status, 409);
    assert.match((await low.json()).error.message, /already keeps 12 MB/);
    store.documents.remove('doc-filler-2');
    await (await getBankStore(DEMO_BANK_ID)).flush();
    await setFileAllowance(DEMO_BANK_ID, 50);
  });
});

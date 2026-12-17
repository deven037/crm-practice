import { deflateSync } from 'node:zlib';
import type { DocumentItem } from './types.js';

/**
 * Tiny sample files for the demo bank (documents, decision 8), so testers have something to
 * open. They are made here, not with the seed's rand(), so the rest of the demo data is unchanged.
 * Each is a real file of its kind: a few hundred bytes to a few KB.
 */

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString();

// ---------- a small PNG ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Buffer) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

type Paint = (x: number, y: number) => [number, number, number];

/** A w×h RGB PNG painted pixel by pixel. */
function png(w: number, h: number, paint: Paint): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y);
      const i = y * (w * 3 + 1) + 1 + x * 3;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const inBox = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x < x1 && y >= y0 && y < y1;

/** An identity card: blue band, photo box, a few grey lines. */
const idCard: Paint = (x, y) => {
  if (!inBox(x, y, 12, 30, 228, 150)) return [231, 236, 246];
  if (y < 52) return [47, 90, 168];
  if (inBox(x, y, 26, 64, 76, 136)) return (x - 51) ** 2 + (y - 88) ** 2 < 180 ? [170, 185, 216] : [207, 216, 234];
  if (inBox(x, y, 90, 70, 200, 78) || inBox(x, y, 90, 88, 170, 96) || inBox(x, y, 90, 124, 150, 130)) return [213, 220, 234];
  if (inBox(x, y, 90, 104, 210, 116)) return [29, 58, 110];
  return [253, 253, 253];
};
/** A screenshot: a window with a red error bar. */
const screen: Paint = (x, y) => {
  if (y < 14) return [52, 58, 72];
  if (inBox(x, y, 20, 40, 220, 62)) return [253, 226, 226];
  if (inBox(x, y, 20, 40, 26, 62)) return [192, 57, 43];
  if (inBox(x, y, 20, 80, 180, 88) || inBox(x, y, 20, 98, 150, 106) || inBox(x, y, 20, 116, 200, 124)) return [222, 226, 233];
  return [246, 247, 250];
};
/** A visiting card. */
const visiting: Paint = (x, y) => {
  if (!inBox(x, y, 16, 34, 224, 146)) return [236, 233, 226];
  if (x < 60) return [31, 157, 99];
  if (inBox(x, y, 76, 56, 200, 68)) return [40, 44, 56];
  if (inBox(x, y, 76, 82, 170, 90) || inBox(x, y, 76, 100, 190, 108) || inBox(x, y, 76, 118, 150, 126)) return [200, 204, 212];
  return [252, 251, 248];
};

// ---------- a small PDF ----------

const pdfText = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

/** A one-page PDF with a title and a few lines of text. */
function pdf(title: string, lines: string[]): Buffer {
  const ops = [`BT /F1 18 Tf 56 770 Td (${pdfText(title)}) Tj ET`, ...lines.map((l, i) => `BT /F1 11 Tf 56 ${736 - i * 18} Td (${pdfText(l)}) Tj ET`)].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---------- the sample files ----------

interface Sample {
  id: string;
  module: string;
  record: (d: SeedLike) => string | undefined;
  name: string;
  categoryId: string;
  by: [string, string];
  days: number;
  bytes?: () => Buffer;
  nameOnly?: number;
}
type SeedLike = { contacts: { id: string }[]; deals: { id: string }[]; tickets: { id: string }[]; accounts: { id: string }[]; leads: { id: string }[] };

const ALEX: [string, string] = ['user-1', 'Alex Admin'];
const RIYA: [string, string] = ['user-2', 'Riya Rep'];
const SAM: [string, string] = ['user-4', 'Sam Sales'];

const SAMPLES: Sample[] = [
  { id: 'doc-sample-1', module: 'contacts', record: (d) => d.contacts[0]?.id, name: 'PAN card.png', categoryId: 'cat-identity', by: RIYA, days: 9, bytes: () => png(240, 180, idCard) },
  {
    id: 'doc-sample-2', module: 'contacts', record: (d) => d.contacts[0]?.id, name: 'Salary slip November.pdf', categoryId: 'cat-income', by: ALEX, days: 5,
    bytes: () => pdf('Salary slip - November', ['Sample file for the Harbor CRM demo.', 'Gross pay: 84,000', 'Deductions: 9,250', 'Net pay: 74,750']),
  },
  {
    id: 'doc-sample-3', module: 'contacts', record: (d) => d.contacts[0]?.id, name: 'Account opening form signed.pdf', categoryId: 'cat-signed', by: RIYA, days: 16,
    bytes: () => pdf('Account opening form', ['Sample file for the Harbor CRM demo.', 'Signed by the customer at the branch.']),
  },
  { id: 'doc-sample-4', module: 'contacts', record: (d) => d.contacts[0]?.id, name: 'old-cheque.png', categoryId: 'cat-other', by: ['', ''], days: 23, nameOnly: 225_280 },
  {
    id: 'doc-sample-5', module: 'deals', record: (d) => d.deals[0]?.id, name: 'Loan application.pdf', categoryId: 'cat-signed', by: SAM, days: 7,
    bytes: () => pdf('Loan application', ['Sample file for the Harbor CRM demo.', 'Amount asked: 12,00,000', 'Term: 60 months']),
  },
  { id: 'doc-sample-6', module: 'tickets', record: (d) => d.tickets[0]?.id, name: 'Screenshot of the error.png', categoryId: 'cat-other', by: RIYA, days: 3, bytes: () => png(240, 150, screen) },
  {
    id: 'doc-sample-7', module: 'accounts', record: (d) => d.accounts[0]?.id, name: 'Statement summary.csv', categoryId: 'cat-statements', by: RIYA, days: 12,
    bytes: () => Buffer.from('Month,Credits,Debits,Balance\nSeptember,412000,388500,96400\nOctober,398200,401900,92700\nNovember,425600,379800,138500\n', 'utf8'),
  },
  { id: 'doc-sample-8', module: 'leads', record: (d) => d.leads[0]?.id, name: 'Visiting card.png', categoryId: 'cat-photos', by: SAM, days: 2, bytes: () => png(240, 180, visiting) },
];

export const SAMPLE_IDS = SAMPLES.filter((s) => s.bytes).map((s) => s.id);

export function sampleDocuments(data: SeedLike): DocumentItem[] {
  const out: DocumentItem[] = [];
  for (const s of SAMPLES) {
    const recordId = s.record(data);
    if (!recordId) continue;
    const at = daysAgo(s.days);
    out.push({
      id: s.id, recordModule: s.module, recordId, name: s.name,
      size: s.bytes ? s.bytes().length : s.nameOnly ?? 0,
      mime: s.name.endsWith('.pdf') ? 'application/pdf' : s.name.endsWith('.png') ? 'image/png' : s.name.endsWith('.csv') ? 'text/csv' : '',
      categoryId: s.categoryId, addedById: s.by[0] || null, addedByName: s.by[1], nameOnly: !!s.nameOnly,
      deletedAt: null, deletedByName: null, history: [], createdAt: at, updatedAt: at,
    });
  }
  return out;
}

/** The bytes of each sample file, by id. */
export function sampleContents(): Map<string, Buffer> {
  return new Map(SAMPLES.filter((s) => s.bytes).map((s) => [s.id, s.bytes!()]));
}

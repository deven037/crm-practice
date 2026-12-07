/** Setup › Import: reading a CSV, matching its columns to fields, and checking rows before anything is saved. Pure; tested. */

/** CSV with quoted cells ("Kapoor, Rhea"), doubled quotes and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell.trim()); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

export interface Target { key: string; label: string; type: string; required?: boolean; custom?: boolean }

const SYNONYMS: Record<string, string[]> = {
  name: ['full name', 'customer name', 'contact name', 'lead name', 'account name', 'company name'],
  email: ['e-mail', 'mail', 'email address', 'email id'],
  phone: ['mobile', 'mobile number', 'phone number', 'contact number', 'cell', 'tel'],
  company: ['organisation', 'organization', 'firm', 'business'],
  title: ['job title', 'designation', 'position', 'role'],
  value: ['amount', 'deal value', 'loan amount', 'value inr'],
  website: ['url', 'site', 'web'],
  industry: ['sector', 'segment'],
  source: ['lead source', 'channel', 'came from'],
  price: ['list price', 'rate', 'mrp'],
  category: ['family', 'product family', 'type'],
};

const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** How sure a column is about a field, 0-100: exact key or label 99, a known other name 92, contains 70, shared start 61. */
export function confidence(column: string, t: Target): number {
  const c = flat(column);
  if (!c) return 0;
  if (c === flat(t.key) || c === flat(t.label)) return 99;
  if ((SYNONYMS[t.key] ?? []).some((s) => flat(s) === c)) return 92;
  const l = flat(t.label);
  if (l.length > 2 && (c.includes(l) || l.includes(c))) return 70;
  if (c.slice(0, 4) === l.slice(0, 4) && c.length >= 4) return 61;
  return 0;
}

/** The best field per column; each field taken once, best matches first. */
export function autoMatch(columns: string[], targets: Target[]): { field: string; score: number }[] {
  const pairs = columns.flatMap((col, i) => targets.map((t) => ({ i, key: t.key, score: confidence(col, t) }))).filter((p) => p.score >= 60).sort((a, b) => b.score - a.score);
  const out = columns.map(() => ({ field: '', score: 0 }));
  const taken = new Set<string>();
  for (const p of pairs) {
    if (out[p.i].field || taken.has(p.key)) continue;
    out[p.i] = { field: p.key, score: p.score };
    taken.add(p.key);
  }
  return out;
}

export interface RowProblem { row: number; field: string; message: string }

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const asNumber = (v: string) => Number(v.replace(/[₹$,\s]/g, ''));
const asDate = (v: string) => {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  const d = m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : new Date(v);
  if (m && (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[1]))) return null;
  return Number.isNaN(d.getTime()) ? null : d;
};

/** One row as field values, or the problems that stop it. Row numbers count the header as row 1. */
export function readRow(cells: string[], mapping: string[], targets: Target[], rowNumber: number): { values: Record<string, string | number>; problems: RowProblem[] } {
  const values: Record<string, string | number> = {};
  const problems: RowProblem[] = [];
  mapping.forEach((key, i) => {
    if (!key) return;
    const t = targets.find((x) => x.key === key)!;
    const v = (cells[i] ?? '').trim();
    if (!v) return;
    if (t.type === 'number' || t.type === 'currency') {
      const n = asNumber(v);
      if (!Number.isFinite(n)) problems.push({ row: rowNumber, field: t.label, message: `"${v}" is not a number` });
      else values[key] = n;
    } else if (t.type === 'date') {
      const d = asDate(v);
      if (!d) problems.push({ row: rowNumber, field: t.label, message: `"${v}" is not a date` });
      else values[key] = d.toISOString();
    } else if (key === 'email' && !isEmail(v)) {
      problems.push({ row: rowNumber, field: t.label, message: `"${v}" is not an email address` });
    } else values[key] = v;
  });
  for (const t of targets.filter((x) => x.required)) {
    if (values[t.key] === undefined && !problems.some((p) => p.field === t.label)) problems.push({ row: rowNumber, field: t.label, message: `${t.label} is empty` });
  }
  return { values, problems };
}

/** The existing record a row looks like: same email, or same phone digits, or same name and company. */
export function findExisting<T extends { id: string; email?: string; phone?: string; name?: string; company?: string }>(values: Record<string, string | number>, rows: T[]): T | undefined {
  const email = String(values.email ?? '').toLowerCase();
  const phone = String(values.phone ?? '').replace(/\D/g, '');
  const name = String(values.name ?? '').toLowerCase();
  return rows.find((r) =>
    (email && r.email?.toLowerCase() === email) ||
    (phone.length >= 7 && (r.phone ?? '').replace(/\D/g, '') === phone) ||
    (!email && !phone && name && r.name?.toLowerCase() === name && String(values.company ?? '').toLowerCase() === (r.company ?? '').toLowerCase()));
}

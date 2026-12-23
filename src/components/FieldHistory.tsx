import { useEffect, useState } from 'react';
import type { CustomFieldModule, FieldHistoryEntry } from '../types';
import { apiFetch } from '../data/apiFetch';
import { isOwnKey } from '../modules';
import { formatDate, formatDateTime } from '../utils';
import { fieldShapes, shapeFor, valueText, type FieldShape } from './LayoutRecordPages';

type Rec = Record<string, unknown> & { id: string };
export interface HistoryLine { text: string; at?: string; by?: string }

/** A field's name for history: custom fields are stored as customFields.<key>. */
export function shapeOfChange(shapes: FieldShape[], field: string): FieldShape {
  if (field.startsWith('customFields.')) {
    const key = field.slice('customFields.'.length);
    return shapes.find((s) => s.customKey === key) ?? { ...shapeFor(key), customKey: key };
  }
  return shapes.find((s) => s.key === field) ?? shapeFor(field);
}

/** One value as the record page would show it ('empty' when there was none). */
export function changeValue(shape: FieldShape, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty';
  const fake: Rec = shape.customKey ? { id: 'h', customFields: { [shape.customKey]: value } } : { id: 'h', [shape.key]: value };
  return valueText(fake, shape) || String(value);
}

/** "Phone: 98450 00000 → 11111 22222; Owner: Riya Rep → Sam Sales". */
export function describeChanges(entry: Pick<FieldHistoryEntry, 'changes'>, shapes: FieldShape[]): string {
  return entry.changes
    .map((c) => { const s = shapeOfChange(shapes, c.field); return `${s.label}: ${changeValue(s, c.from)} → ${changeValue(s, c.to)}`; })
    .join('; ');
}

/** Field changes and the record's own history (stage moves, creation), newest first. */
export function mergeHistory(entries: FieldHistoryEntry[], older: HistoryLine[], shapes: FieldShape[], skip: string[] = []): HistoryLine[] {
  const changes = entries
    .map((e) => ({ ...e, changes: e.changes.filter((c) => !skip.includes(c.field)) }))
    .filter((e) => e.changes.length)
    .map((e) => ({ text: describeChanges(e, shapes), at: e.at, by: e.byName }));
  return [...changes, ...older].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

/** Fields whose moves the record's own history already tells (a deal's stage, a quote's status). */
export const toldElsewhere = (module: string) => (module === 'deals' || isOwnKey(module) ? ['stage', 'stageAt', 'stageHistory'] : module === 'quotes' || module === 'campaigns' ? ['status'] : []);

/**
 * The History card (fix batch 2, findings K8 and F21): every saved change, field by field,
 * with who made it and when, next to the stage moves the record keeps itself.
 */
export function FieldHistory({ module, record, older }: { module: CustomFieldModule; record: Rec; older: HistoryLine[] }) {
  const [entries, setEntries] = useState<FieldHistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The record's own copy changes after a save: load again then.
  const stamp = JSON.stringify(record).length + String(record.updatedAt ?? '');
  useEffect(() => {
    let live = true;
    apiFetch<FieldHistoryEntry[]>(`/${module}/${record.id}/field-history`)
      .then((rows) => { if (live) setEntries(rows); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [module, record.id, stamp]);

  const rows = mergeHistory(entries ?? [], older, fieldShapes(module), toldElsewhere(module));
  if (!rows.length) return <p className="muted lrp-empty">{entries || failed ? 'Nothing has changed yet.' : 'Loading the history…'}</p>;
  return (
    <ul className="lrp-lines field-history" data-testid="field-history">
      {rows.slice(0, 100).map((l, i) => (
        <li key={i}>
          <i aria-hidden="true" />
          <span className="lrp-l-t">{l.text}</span>
          {(l.at || l.by) && <span className="lrp-l-m" title={l.at ? formatDateTime(l.at) : undefined}>{[l.by, l.at ? formatDate(l.at) : ''].filter(Boolean).join(' · ')}</span>}
        </li>
      ))}
      {failed && <li className="muted">Field changes could not be loaded.</li>}
    </ul>
  );
}

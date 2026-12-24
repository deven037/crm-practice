/** A view shown as a table (the columns picked, groups and totals) or a board (columns by a picklist or person). */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Inbox } from 'lucide-react';
import { MODS, Rec, recordLink, VField, ViewBody, cellText, fieldIn, fieldLabel, groupRows, groupable, numeric, sumText, sums } from './viewLogic';

const STEP = 100;

/** Rows people can tick, for changing many at once. */
export interface Selecting { ids: string[]; onChange: (ids: string[]) => void; nameOf: (r: Rec) => string }

export function ViewTable({ view, fields, rows, onSort, limit: fixed, select }: {
  view: ViewBody; fields: VField[]; rows: Rec[]; onSort?: (f: string) => void; limit?: number; select?: Selecting;
}) {
  const [more, setMore] = useState(STEP);
  const limit = fixed ?? more;
  const m = MODS[view.mod];
  const cols = view.cols.length ? view.cols : [m.title];
  const shown = rows.slice(0, limit);
  const groups = groupable(fieldIn(fields, view.group)) ? groupRows(view, fields, shown) : null;
  const totals = view.totals.filter((k) => numeric(fieldIn(fields, k)));
  const all = sums(view.mod, fields, totals, rows);
  const cell = (k: string, r: Rec, i: number) => {
    const text = cellText(view.mod, fields, k, r);
    const num = numeric(fieldIn(fields, k));
    const to = i === 0 ? recordLink(view.mod, r.id) : null;
    return <td key={k} className={num ? 'num' : undefined} data-l={fieldLabel(fields, k)}>{to ? <Link to={to}>{text}</Link> : text}</td>;
  };
  const line = (r: Rec) => <tr key={r.id}>{select && <td className="sv-ck"><input type="checkbox" aria-label={`Select ${select.nameOf(r)}`} checked={select.ids.includes(r.id)} onChange={() => select.onChange(select.ids.includes(r.id) ? select.ids.filter((x) => x !== r.id) : [...select.ids, r.id])} /></td>}{cols.map((k, i) => cell(k, r, i))}</tr>;
  if (!rows.length) return <div className="sv-empty"><Inbox size={28} aria-hidden="true" /><b>No {m.name.toLowerCase()} match this view.</b><span>Change a condition, or pick another view.</span></div>;
  return (
    <>
      <div className="sv-tw">
        <table className="sv-table sv-stack" data-testid="saved-view-table">
          <thead>
            <tr>
              {select && <th className="sv-ck"><input type="checkbox" aria-label="Select all shown" checked={shown.every((r) => select.ids.includes(r.id))} onChange={(e) => select.onChange(e.target.checked ? shown.map((r) => r.id) : [])} /></th>}
              {cols.map((k) => {
                const f = fieldIn(fields, k);
                const on = view.sort.f === k;
                const label = fieldLabel(fields, k);
                return (
                  <th key={k} className={numeric(f) ? 'num' : undefined} aria-sort={on ? (view.sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {onSort && f ? (
                      <button type="button" onClick={() => onSort(k)}>{label}{on && (view.sort.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}</button>
                    ) : label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {groups
              ? groups.filter((g) => g.rows.length).map((g) => [
                <tr key={`g-${g.key}`} className="sv-gh"><td colSpan={cols.length + (select ? 1 : 0)}>{g.label} · {g.rows.length}{totals.map((k) => ` · ${fieldLabel(fields, k)} ${sumText(fieldIn(fields, k), g.sums[k] ?? 0)}`).join('')}</td></tr>,
                ...g.rows.map(line),
              ])
              : shown.map(line)}
            {totals.length > 0 && (
              <tr className="sv-tot">
                {select && <td />}
                {cols.map((k, i) => <td key={k} className={totals.includes(k) ? 'num' : undefined} data-l={fieldLabel(fields, k)}>{i === 0 ? `Total · ${rows.length}` : totals.includes(k) ? sumText(fieldIn(fields, k), all[k]) : ''}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {totals.some((k) => !cols.includes(k)) && <p className="sv-hint">Totals: {totals.filter((k) => !cols.includes(k)).map((k) => `${fieldLabel(fields, k)} ${sumText(fieldIn(fields, k), all[k])}`).join(' · ')}</p>}
      {!fixed && rows.length > limit && (
        <div className="sv-more"><span>Showing {limit} of {rows.length}</span><button type="button" className="btn" onClick={() => setMore(limit + STEP)}>Show {Math.min(STEP, rows.length - limit)} more</button></div>
      )}
    </>
  );
}

export function ViewBoard({ view, fields, rows, perColumn = 30 }: { view: ViewBody; fields: VField[]; rows: Rec[]; perColumn?: number }) {
  const m = MODS[view.mod];
  const groups = groupRows(view, fields, rows);
  if (!groups.length) return <div className="sv-empty"><b>Pick the field the board’s columns come from.</b></div>;
  const extra = (view.cols.length ? view.cols : m.cols).filter((k) => k !== m.title && k !== view.group).slice(0, 2);
  const totals = view.totals.filter((k) => numeric(fieldIn(fields, k)));
  return (
    <div className="sv-board" data-testid="saved-view-board">
      {groups.map((g) => (
        <section className="sv-col" key={g.key} aria-label={`${g.label}, ${g.rows.length}`}>
          <h4><span>{g.label}</span><span>{g.rows.length}{totals.map((k) => ` · ${sumText(fieldIn(fields, k), g.sums[k] ?? 0)}`).join('')}</span></h4>
          {g.rows.slice(0, perColumn).map((r) => {
            const inner = <><b>{cellText(view.mod, fields, m.title, r)}</b>{extra.map((k) => <span key={k}>{cellText(view.mod, fields, k, r)}</span>)}</>;
            const to = recordLink(view.mod, r.id);
            return to ? <Link key={r.id} to={to} className="sv-bc">{inner}</Link> : <div key={r.id} className="sv-bc">{inner}</div>;
          })}
          {g.rows.length > perColumn && <p className="sv-hint">{g.rows.length - perColumn} more</p>}
        </section>
      ))}
    </div>
  );
}

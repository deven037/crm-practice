/** Parts the report pages share: change arrows, headline figures, the table and the records behind a number. */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { SlideOver } from '../../components/SlideOver';
import { bankMoney, num } from '../../bankFormat';
import { recordLink, ViewModule } from '../views/viewLogic';
import { session } from '../views/viewStore';
import {
  Behind, Change, Field, Figure, ModuleInfo, ReportBody, Result, asView, changeText, fieldBy, figureName, figureText, modName, modOne, niceDay, rowTitle,
} from './reportLogic';
import { Ask, reportsApi } from './reportStore';
import type { Pick } from './ReportChart';

export function Chg({ m, c }: { m: Figure; c: Change | undefined }) {
  const t = c === undefined ? null : changeText(m, c);
  return t && <span className={`rp-chg ${t.tone}`}>{t.text}</span>;
}

export function Figures({ report: r, res, fields, modules, onPick }: { report: ReportBody; res: Result; fields: Field[]; modules: ModuleInfo[]; onPick: Pick }) {
  return (
    <>
      {r.ms.map((m, i) => (
        <button type="button" key={i} onClick={() => onPick(null, null)} title={`${figureText(m, res.total[i], fields, true)}. Show these records`} data-testid="report-figure">
          <span>{figureName(m, r, modules)}</span>
          <b>{figureText(m, res.total[i], fields)}</b> <Chg m={m} c={res.chg?.[i]} />
        </button>
      ))}
    </>
  );
}

export function ReportTable({ report: r, res, fields, modules, onPick }: { report: ReportBody; res: Result; fields: Field[]; modules: ModuleInfo[]; onPick: Pick }) {
  if (!res.rows.length) return null;
  const n = (m: Figure, v: number | null, row: string | null, col: string | null = null) => (v === null
    ? <span className="rp-z">–</span>
    : <button type="button" onClick={() => onPick(row, col)} title={`${figureText(m, v, fields, true)}. Show these records`}>{figureText(m, v, fields)}</button>);
  const partial = res.rows.length < res.groups;
  const withChange = !r.col && res.rows.some((x) => x.chg !== undefined);
  // With columns, the first figure fills them and is the Total; the other figures follow.
  const more = r.col ? r.ms.slice(1) : [];
  return (
    <div className="sv-tw rp-tw">
      <table className="sv-table rp-table" data-testid="report-table">
        <thead>
          <tr>
            <th scope="col">{rowTitle(r, fields)}</th>
            {r.col
              ? <>{res.cols.map((c) => <th scope="col" className="num" key={c.key}>{c.label}</th>)}<th scope="col" className="num">Total</th>{more.map((m, i) => <th scope="col" className="num" key={i}>{figureName(m, r, modules)}</th>)}</>
              : r.ms.map((m, i) => [<th scope="col" className="num" key={i}>{figureName(m, r, modules)}</th>, i === 0 && withChange && <th scope="col" className="num" key="chg">Change</th>])}
          </tr>
        </thead>
        <tbody>
          {res.rows.map((x) => (
            <tr key={x.key}>
              <td>{x.label}</td>
              {r.col
                ? <>{x.cells!.map((v, k) => <td className="num" key={k}>{n(r.ms[0], v, x.key, res.cols[k].key)}</td>)}<td className="num"><b>{n(r.ms[0], x.v[0], x.key)}</b></td>{more.map((m, i) => <td className="num" key={i}>{n(m, x.v[i + 1], x.key)}</td>)}</>
                : r.ms.map((m, i) => [<td className="num" key={i}>{n(m, x.v[i], x.key)}</td>, i === 0 && withChange && <td className="num" key="chg"><Chg m={m} c={x.chg} /></td>])}
            </tr>
          ))}
          <tr className="sv-tot">
            <td>Total{partial && <small className="sv-hint"> all {res.groups} groups</small>}</td>
            {r.col
              ? <>{res.cols.map((c) => <td className="num" key={c.key}>{n(r.ms[0], c.v, null, c.key)}</td>)}<td className="num">{n(r.ms[0], res.total[0], null)}</td>{more.map((m, i) => <td className="num" key={i}>{n(m, res.total[i + 1], null)}</td>)}</>
              : r.ms.map((m, i) => [<td className="num" key={i}>{n(m, res.total[i], null)}</td>, i === 0 && withChange && <td className="num" key="chg"><Chg m={m} c={res.chg?.[0]} /></td>])}
          </tr>
        </tbody>
      </table>
      {res.moreCols > 0 && <p className="sv-hint rp-note">The first {res.cols.length} columns show; {res.moreCols} more are in the totals.</p>}
    </div>
  );
}

const cellText = (type: string, v: unknown): string => {
  if (v === null || v === undefined || v === '') return '–';
  if (type === 'money') return bankMoney(Number(v));
  if (type === 'number' || type === 'hours') return num(Number(v), 1);
  if (type === 'date') return niceDay(String(v));
  return Array.isArray(v) ? v.join(', ') : String(v);
};

/** The records behind one number, 50 at a time, with a way into the module's own list. */
export function RecordsDrawer({ ask, report: r, res, fields, at, onClose }: { ask: Ask; report: ReportBody; res: Result; fields: Field[]; at: { row: string | null; col: string | null }; onClose: () => void }) {
  const navigate = useNavigate();
  const [got, setGot] = useState<Behind | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const more = (skip: number) => {
    setBusy(true); setError('');
    reportsApi.records(ask, at.row, at.col, skip).then(
      (b) => setGot((g) => (g && skip ? { ...b, rows: [...g.rows, ...b.rows] } : b)),
      (e: Error) => setError(e.message),
    ).finally(() => setBusy(false));
  };
  useEffect(() => { more(0); }, []);
  const mod = r.mod as ViewModule;
  const words = [at.row !== null && res.rows.find((x) => x.key === at.row)?.label, at.col !== null && res.cols.find((c) => c.key === at.col)?.label].filter(Boolean).join(', ');
  const view = asView(r, res, fields, at.row, at.col);
  const openList = () => { session.drafts[mod] = view!; navigate(`/${mod}`); };
  return (
    <SlideOver title={words || 'All records in this report'} onClose={onClose} testId="report-records" footer={<>
      {got && got.rows.length < got.total && <button type="button" className="btn" disabled={busy} onClick={() => more(got.rows.length)}>Show more</button>}
      {view && <button type="button" className="btn btn-primary" onClick={openList} data-testid="report-open-list">Open in {modName(mod)}</button>}
      {!view && <button type="button" className="btn" onClick={onClose}>Close</button>}
    </>}>
      {error && <div className="sv-probs bad">{error} <button type="button" className="btn-link" onClick={() => more(got?.rows.length ?? 0)}>Try again</button></div>}
      {!got && !error && <p className="sv-hint">Loading records…</p>}
      {got && (
        <>
          <p className="sv-hint rp-behind">{num(got.total)} {got.total === 1 ? modOne(mod) : modName(mod).toLowerCase()} behind this number{got.rows.length < got.total ? `. First ${got.rows.length} shown` : ''}.</p>
          <ul className="rp-recs">
            {got.rows.map((x) => (
              <li key={x.id}>
                <Link to={recordLink(mod, x.id) ?? '#'}>{x.name}</Link>
                <dl>{got.columns.map((c, i) => <div key={c.key}><dt>{c.label}</dt><dd>{cellText(c.type, x.cells[i])}</dd></div>)}</dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </SlideOver>
  );
}

export const periodLabel = (r: ReportBody, fields: Field[]) => fieldBy(fields, r.dateF)?.label ?? 'Period';

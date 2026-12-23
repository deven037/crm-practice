/** A report in small: on the Dashboard as a card, and at the top of the Reports page. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Report, fieldsOf, figureText, modName, periodName } from './reportLogic';
import { useReports, useResult } from './reportStore';
import { ReportChart } from './ReportChart';
import { Chg } from './reportBits';

function Peek({ report: r }: { report: Report }) {
  const { modules } = useReports();
  const { res, error, busy } = useResult({ id: r.id });
  const fields = fieldsOf(modules, r);
  if (error && !res) return <p className="sv-hint">{error}</p>;
  if (!res) return <p className="sv-hint" aria-busy={busy}>Working it out…</p>;
  return (
    <>
      {r.show !== 'donut' && <span className="rp-peek"><b>{figureText(r.ms[0], res.total[0], fields)}</b> {res.chg && <><Chg m={r.ms[0]} c={res.chg[0]} /> {res.chg[0] !== null && <small>on the same days last period</small>}</>}</span>}
      {r.row ? <ReportChart report={r} res={res} fields={fields} small /> : null}
    </>
  );
}

export function ReportPeek({ report }: { report: Report }) {
  return (
    <>
      <span className="rp-pin-h"><b>{report.name}</b><small>{modName(report.mod)} · {periodName(report.period).toLowerCase()}</small></span>
      <Peek report={report} />
    </>
  );
}

export function ReportDashCard({ report, controls }: { report: Report; controls?: ReactNode }) {
  return (
    <div data-testid={`dash-report-${report.id}`}>
      <div className="db-wh"><h2>{report.name}</h2><span className="db-muted db-sub">{periodName(report.period)}</span><Link to={`/reports/${report.id}`} className="db-link" aria-label={`Open the report ${report.name}`}>Open</Link>{controls}</div>
      <div className="db-wb rp-dash"><Peek report={report} /></div>
    </div>
  );
}

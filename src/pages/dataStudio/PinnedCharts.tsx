import { Link } from 'react-router-dom';
import { PinOff } from 'lucide-react';
import type { Pin } from './dsApi';
import { BarRows, LineChart } from './ReportPage';
import '../../styles/data-studio.css';

/** Charts a person pinned from Data Studio reports, drawn on their Dashboard (module 13). */
export function PinnedCharts({ pins, onUnpin }: { pins: Pin[]; onUnpin: (pin: Pin) => void }) {
  return (
    <div className="ds3 ds-pins" data-testid="dash-studio-pins">
      {pins.map((p) => (
        <section key={p.id} className="pin-chart">
          <div className="chart-h">
            <h3><Link to={`/data-studio/runs/${p.runId}/report`}>{p.chart.title}</Link></h3>
            <button type="button" className="btn btn-ghost sq" style={{ width: 30, height: 30, minHeight: 30 }} aria-label={`Unpin ${p.chart.title}`} title="Take off the Dashboard" onClick={() => onUnpin(p)}>
              <PinOff size={14} aria-hidden="true" />
            </button>
          </div>
          <span className="pin-src mono">{p.datasetName} · pinned {new Date(p.pinnedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
          {p.chart.type === 'line' ? <LineChart chart={p.chart} /> : <BarRows chart={{ ...p.chart, labels: p.chart.labels.slice(0, 8), values: p.chart.values.slice(0, 8) }} isMoney={Boolean(p.chart.money)} />}
        </section>
      ))}
    </div>
  );
}

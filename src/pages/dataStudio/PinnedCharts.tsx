import { Link } from 'react-router-dom';
import { PinOff } from 'lucide-react';
import type { Pin } from './dsApi';
import { ChartBody } from './ChartView';
import { readChart } from './dsCharts';
import '../../styles/data-studio.css';
import { bankLocale } from '../../bankFormat';

/** Charts a person pinned from Data Studio reports, drawn on their Dashboard (module 13). */
export function PinnedCharts({ pins, onUnpin }: { pins: Pin[]; onUnpin: (pin: Pin) => void }) {
  return (
    <div className="ds3 ds-pins" data-testid="dash-studio-pins">
      {pins.map((p) => {
        // Older pins say money: true instead of format; readChart reads both.
        const read = readChart(p.chart);
        return (
          <section key={p.id} className="pin-chart" data-type={p.chart.type}>
            <div className="chart-h">
              <h3><Link to={`/data-studio/runs/${p.runId}/report`}>{p.chart.title}</Link></h3>
              <button type="button" className="btn btn-ghost sq" style={{ width: 30, height: 30, minHeight: 30 }} aria-label={`Unpin ${p.chart.title}`} title="Take off the Dashboard" onClick={() => onUnpin(p)}>
                <PinOff size={14} aria-hidden="true" />
              </button>
            </div>
            <span className="pin-src mono">{p.datasetName} · pinned {new Date(p.pinnedAt).toLocaleDateString(bankLocale(), { day: 'numeric', month: 'short' })}</span>
            {'chart' in read
              ? <ChartBody chart={read.chart.type === 'bar' && !read.chart.series ? { ...read.chart, labels: read.chart.labels.slice(0, 8), values: read.chart.values.slice(0, 8) } : read.chart} />
              : <span className="muted" style={{ fontSize: 12.5 }}>This chart can no longer be drawn. Open the report to see it.</span>}
          </section>
        );
      })}
    </div>
  );
}

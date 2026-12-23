/**
 * One card made in Setup › Cards, as people see it on a record page or the Dashboard (and in the builder's
 * preview). It looks exactly like the CRM's own cards: no "custom" tag anywhere (owner rule).
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, BarChart3, Box, Building2, Calendar, CheckSquare, ChevronDown, ChevronUp, Circle, Check, EyeOff, FileText, History,
  Lock, MapPin, Phone, PieChart, Plus, Shield, Star, Ticket, TrendingUp, User, Zap, ExternalLink, PhoneCall, type LucideIcon,
} from 'lucide-react';
import { modulePath } from '../../utils/recordPath';
import { moneyShort } from '../quotes/quoteLogic';
import { actionTarget, ago, CardBody, CardContext, CardResult, evaluate, show, linkOf, rowsFor, collectionName } from './cardLogic';

export const CARD_ICONS: Record<string, LucideIcon> = {
  box: Box, star: Star, chart: BarChart3, pie: PieChart, warn: AlertTriangle, lock: Lock, shield: Shield, ticket: Ticket, checksq: CheckSquare,
  bolt: Zap, history: History, user: User, building: Building2, deal: TrendingUp, file: FileText, calendar: Calendar, call: Phone, pin: MapPin,
};
export const CARD_COLORS = ['#1d3a6e', '#2f6fe0', '#0f97a8', '#1f9d63', '#c77700', '#d9467a', '#a12626', '#6d4fd6', '#5a6272'];
const PAL = ['#2f6fe0', '#1f9d63', '#e08a00', '#7a5af0', '#d9467a', '#0f97a8', '#8a94a6'];
const TONE: Record<string, string> = { won: 'ok', 'closed won': 'ok', resolved: 'ok', closed: 'ok', verified: 'ok', high: 'bad', urgent: 'bad', lost: 'bad', 'closed lost': 'bad', open: 'warn', 'in progress': 'warn', medium: 'warn', pending: 'warn' };

export function CardIcon({ name, size = 15 }: { name: string; size?: number }) {
  const I = CARD_ICONS[name] ?? Box;
  return <I size={size} aria-hidden="true" />;
}

interface Props {
  card: CardBody & { id?: string };
  ctx: CardContext;
  phone?: boolean;
  /** Show a card that would be hidden, faded, with the reason (builder preview, Customise). */
  ghost?: boolean;
  /** Grid span on a 12-column page; 0 for none. */
  span?: number;
  /** A precomputed result (the builder works it out once for the preview and its notes). */
  result?: CardResult;
  testId?: string;
  /** Put at the end of the header (the Dashboard's Customise controls). */
  extra?: ReactNode;
}

export function CardView({ card, ctx, phone, ghost, span = 0, result, testId, extra }: Props) {
  const [open, setOpen] = useState(false);
  const res = result ?? evaluate(card, ctx, { phone });
  const style = { ...(span ? { gridColumn: `span ${span}` } : {}), ['--c' as string]: card.color };
  const name = card.name || 'Untitled card';
  if (res.hidden !== undefined) {
    if (!ghost) return null;
    return (
      <section className="bc bc-ghost" style={style} aria-label={name} data-testid={testId}>
        <div className="bc-h"><span className="bc-ci"><CardIcon name={card.icon} /></span><b>{name}</b><span className="bc-sp" />{extra}</div>
        <div className="bc-b"><div className="bc-empty bc-why"><EyeOff size={15} aria-hidden="true" /><span>{res.hidden}</span></div></div>
      </section>
    );
  }
  const r = res;
  const body = r.body;
  if (body.type === 'alert') {
    return (
      <div className={`bc-alert t-${card.alert.tone}`} style={style} role={card.alert.tone === 'danger' ? 'alert' : 'status'} data-testid={testId}>
        <span className="bc-ai"><CardIcon name={card.icon} size={18} /></span>
        <div className="bc-at"><b>{name}</b><span>{body.message}</span></div>
        {card.alert.button && (card.alert.scope === 'self'
          ? <Link className="btn btn-small" to={actionTarget({ label: '', kind: 'log', module: '', prefill: '', url: '' }, ctx).to!}>{card.alert.button}</Link>
          : <Link className="btn btn-small" to={modulePath(card.alert.scope.split('.')[0])}>{card.alert.button}</Link>)}
        {extra}
      </div>
    );
  }
  const foldable = !!phone && card.phone === 'collapse';
  const folded = foldable && !open;
  const header = card.type !== 'actions' ? card.actions.slice(0, 2) : [];
  const buttons = (list: CardBody['actions'], main: boolean) => list.map((a, i) => {
    const t = actionTarget(a, ctx);
    const Icon = a.kind === 'link' ? ExternalLink : a.kind === 'log' ? PhoneCall : Plus;
    const cls = `btn ${main ? (i ? '' : 'btn-primary') : 'btn-small'}`;
    return t.href
      ? <a key={i} className={cls} href={t.href} target="_blank" rel="noreferrer noopener"><Icon size={14} aria-hidden="true" />{a.label || 'Untitled'}</a>
      : t.to ? <Link key={i} className={cls} to={t.to}><Icon size={14} aria-hidden="true" />{a.label || 'Untitled'}</Link>
      : <button key={i} type="button" className={cls} disabled title="This link has no address yet"><Icon size={14} aria-hidden="true" />{a.label || 'Untitled'}</button>;
  });
  return (
    <section className={`bc${folded ? ' bc-folded' : ''}`} style={style} aria-label={name} data-testid={testId}>
      {foldable ? (
        <button type="button" className="bc-h bc-fold" aria-expanded={!folded} onClick={() => setOpen(!open)}>
          <span className="bc-ci"><CardIcon name={card.icon} /></span><b>{name}</b>{r.count !== undefined && <span className="bc-cnt">{r.count}</span>}
          <span className="bc-sp" />{folded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
        </button>
      ) : (
        <div className="bc-h">
          <span className="bc-ci"><CardIcon name={card.icon} /></span><b>{name}</b>{r.count !== undefined && <span className="bc-cnt">{r.count}</span>}
          <span className="bc-sp" />{!phone && header.length > 0 && <span className="bc-hacts">{buttons(header, false)}</span>}{extra}
        </div>
      )}
      {!folded && (
        <div className="bc-b">
          <Body card={card} ctx={ctx} r={r} />
          {phone && header.length > 0 && <div className="bc-qa" style={{ marginTop: 10 }}>{buttons(header, false)}</div>}
          {card.type === 'actions' && <div className="bc-qa">{buttons(card.actions, true)}</div>}
        </div>
      )}
    </section>
  );
}

function Body({ card, ctx, r }: { card: CardBody; ctx: CardContext; r: Extract<CardResult, { empty: boolean }> }) {
  const b = r.body;
  const none = (t?: string) => <div className="bc-empty">{t || card.empty || 'Nothing here yet.'}</div>;
  switch (b.type) {
    case 'list': {
      if (!b.rows.length || !b.columns.length) return none();
      const cols = `minmax(0,1.35fr)${' minmax(0,1fr)'.repeat(b.columns.length - 1)}`;
      const toAll = rowsFor(card.source, ctx).length && linkOf(b.collection, { id: '' }) ? `/${b.collection}` : null;
      return (
        <>
          <div className="bc-rows" role="table" aria-label={card.name}>
            <div className="bc-row bc-rh" role="row" style={{ gridTemplateColumns: cols }}>{b.columns.map((c) => <span key={c.key} role="columnheader">{c.label}</span>)}</div>
            {b.rows.map((row) => {
              const to = linkOf(b.collection, row);
              return (
                <div key={row.id} className="bc-row" role="row" style={{ gridTemplateColumns: cols }}>
                  {b.columns.map((c, i) => {
                    const v = show(b.collection, c.key, row);
                    const tone = c.type === 'dropdown' ? TONE[v.toLowerCase()] : undefined;
                    const cell = tone ? <span className={`bc-tg ${tone}`}>{v}</span> : v;
                    return <span key={c.key} role="cell" className={i ? 'bc-cv' : 'bc-c1'}>{i ? <em>{c.label}</em> : null}{i === 0 && to ? <Link to={to}>{cell}</Link> : cell}</span>;
                  })}
                </div>
              );
            })}
          </div>
          {card.viewAll && toAll && <Link className="bc-foot" to={toAll}>{b.total > b.rows.length ? `View all ${b.total}` : `Go to ${collectionName(b.collection)}`}<ArrowRight size={13} aria-hidden="true" /></Link>}
        </>
      );
    }
    case 'figures':
      if (!b.figures.length) return none('Add a figure.');
      return <div className="bc-figs">{b.figures.map((f, i) => <div key={i} className="bc-fig"><b>{f.value}</b><span>{f.label}</span>{f.sub && <small>{f.sub}</small>}</div>)}</div>;
    case 'fields':
      if (!b.items.length) return none('No values to show.');
      return <dl className="bc-dl" style={{ ['--cols' as string]: b.columns }}>{b.items.map((x, i) => <div key={i}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}</dl>;
    case 'checklist': {
      if (!b.items.length) return none('Add items.');
      const pct = Math.round((b.done / b.items.length) * 100);
      return (
        <>
          {b.progress && <><div className="bc-prog" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${b.done} of ${b.items.length} done`}><i style={{ width: `${pct}%` }} /></div><div className="bc-progt">{b.done} of {b.items.length} done</div></>}
          <ul className="bc-chk">{b.items.map((x, i) => <li key={i} className={x.done ? 'ok' : ''}><span>{x.done ? <Check size={12} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}</span>{x.label}<span className="bc-sr">{x.done ? ' (done)' : ' (to do)'}</span></li>)}</ul>
        </>
      );
    }
    case 'timeline':
      if (!b.events.length) return none('Nothing has happened yet.');
      return <ol className="bc-tl">{b.events.map((e, i) => <li key={i}><span className="bc-tli"><History size={13} aria-hidden="true" /></span><div>{e.to ? <Link to={e.to}><b>{e.text}</b></Link> : <b>{e.text}</b>}<small>{ago(e.at)}{card.timeline.who && e.by ? ` · ${e.by}` : ''}</small></div></li>)}</ol>;
    case 'chart': {
      if (!b.parts.length) return none();
      const f = (v: number) => (b.money ? moneyShort(v) : String(v));
      const tot = b.parts.reduce((a, x) => a + x.value, 0);
      if (b.kind === 'donut') {
        let at = 0;
        const stops = b.parts.map((p, i) => { const a = at; at += (p.value / (tot || 1)) * 360; return `${PAL[i % PAL.length]} ${a}deg ${at}deg`; }).join(',');
        return (
          <div className="bc-donut">
            <div className="bc-ring" style={{ background: `conic-gradient(${stops})` }} role="img" aria-label={b.parts.map((p) => `${p.label} ${f(p.value)}`).join(', ')}><b>{f(tot)}</b></div>
            <div className="bc-lg">{b.parts.map((p, i) => <div key={p.label}><i style={{ background: PAL[i % PAL.length] }} /><span>{p.label}</span><b>{f(p.value)}</b></div>)}</div>
          </div>
        );
      }
      const max = b.parts[0].value || 1;
      return <div className="bc-bars">{b.parts.map((p, i) => <div key={p.label} className="bc-bar"><span>{p.label}</span><span className="bc-tr"><i style={{ width: `${Math.max(4, (p.value / max) * 100)}%`, background: PAL[i % PAL.length] }} /></span><b>{f(p.value)}</b></div>)}</div>;
    }
    case 'actions':
      return card.actions.length ? null : none('Add buttons.');
    default:
      return null;
  }
}

/** Placeholder look for a card in lists (library tiles, the layout editor). */
export function CardChip({ card }: { card: Pick<CardBody, 'icon' | 'color'> }) {
  return <span className="bc-ci" style={{ ['--c' as string]: card.color }}><CardIcon name={card.icon} size={14} /></span>;
}
export { Shield as CardShieldIcon };

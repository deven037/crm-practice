/**
 * Setup › Cards (Card Builder, design/v3/card-builder.html): every card the bank has made, for record pages
 * and for the Dashboard. A card is made and changed here; it is placed on a page in Customise page layout,
 * and on the Dashboard by each person from + Add card.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LayoutDashboard, LayoutTemplate, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import type { CustomFieldModule } from '../../types';
import { getAllSync } from '../../data/store';
import { useSetup } from '../setup/SetupContext';
import { Dialog, ScreenHead } from '../setup/setupBits';
import { moduleName, setupModules } from '../setup/setupLogic';
import { CardIcon, CardView } from './CardView';
import { blankBody, CARD_TYPES, CardBody, CardDef, CardType, evaluate, Rec, RECORD_ONLY, TYPES } from './cardLogic';
import { cardsApi } from './cardApi';

type PlaceFilter = 'all' | 'record' | 'dashboard';

/** A record to show a card on in previews: the first one it has something to show for. */
export function sampleRecord(b: CardBody): Rec | undefined {
  if (b.place !== 'record' || !b.module) return undefined;
  const rows = getAllSync<Rec>(b.module);
  return rows.slice(0, 40).find((r) => { const x = evaluate(b, { record: r, module: b.module }); return x.hidden === undefined && !x.empty; }) ?? rows[0];
}

export function SetupCards() {
  const { settings } = useSetup();
  const navigate = useNavigate();
  const [cards, setCards] = useState<CardDef[] | null>(null);
  const [failed, setFailed] = useState('');
  const [place, setPlace] = useState<PlaceFilter>('all');
  const [kind, setKind] = useState<CardType | 'all'>('all');
  const [find, setFind] = useState('');
  const [making, setMaking] = useState(false);
  const [del, setDel] = useState<CardDef | null>(null);

  const load = () => cardsApi.list().then(setCards).catch((e) => setFailed(e instanceof Error ? e.message : 'Cards could not be loaded.'));
  useEffect(() => { void load(); }, []);

  const shown = useMemo(() => (cards ?? []).filter((c) => {
    const b = c.published ?? c.draft;
    if (place !== 'all' && b.place !== place) return false;
    if (kind !== 'all' && b.type !== kind) return false;
    const q = find.trim().toLowerCase();
    return !q || `${b.name} ${b.description} ${b.module ? moduleName(b.module) : 'dashboard'}`.toLowerCase().includes(q);
  }), [cards, place, kind, find]);

  return (
    <>
      <ScreenHead
        eyebrow="Build"
        title="Cards"
        text="Cards for record pages and the Dashboard. Make and change them here, then place record cards in each module’s Customise page layout; people add Dashboard cards from + Add card."
        actions={<button type="button" className="btn btn-primary" onClick={() => setMaking(true)} data-testid="cards-new"><Plus size={15} aria-hidden="true" />New card</button>}
      />
      {failed ? <div className="su-card empty" role="alert"><b>Cards could not be loaded</b>{failed}</div> : !cards ? <div className="su-card empty" aria-busy="true"><b>Loading cards…</b></div> : (
        <>
          <div className="cb-bar">
            <label className="cb-find"><Search size={15} aria-hidden="true" /><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a card" aria-label="Find a card" data-testid="cards-find" /></label>
            <div className="cb-seg" role="group" aria-label="Where cards go">
              {(['all', 'record', 'dashboard'] as PlaceFilter[]).map((p) => (
                <button key={p} type="button" aria-pressed={place === p} onClick={() => setPlace(p)} data-testid={`cards-place-${p}`}>{p === 'all' ? 'All' : p === 'record' ? 'Record pages' : 'Dashboard'}</button>
              ))}
            </div>
            <select value={kind} onChange={(e) => setKind(e.target.value as CardType | 'all')} aria-label="Kind of card" data-testid="cards-kind">
              <option value="all">Every kind</option>{CARD_TYPES.map((t) => <option key={t} value={t}>{TYPES[t].name}</option>)}
            </select>
          </div>
          {!shown.length ? (
            <div className="su-card empty"><b>{cards.length ? 'No card matches' : 'No cards yet'}</b>{cards.length ? 'Try another filter.' : 'Make the first one with New card.'}</div>
          ) : (
            <div className="cb-grid">
              {shown.map((c) => <Tile key={c.id} c={c} onDelete={() => setDel(c)} />)}
            </div>
          )}
        </>
      )}
      {making && <NewCard roles={settings.roleDefs.map((r) => r.id)} taken={(cards ?? []).map((c) => c.draft.name)} onClose={() => setMaking(false)} onMade={(c) => navigate(`/setup/cards/${c.id}`)} />}
      {del && <DeleteCard c={del} onClose={() => setDel(null)} onDone={() => { setDel(null); void load(); }} />}
    </>
  );
}

function status(c: CardDef): { text: string; tone: 'live' | 'draft' } {
  if (!c.published) return { text: 'Draft', tone: 'draft' };
  const changed = JSON.stringify(c.draft) !== JSON.stringify(c.published);
  return changed ? { text: `v${c.version} · changes not published`, tone: 'draft' } : { text: `Live · v${c.version}`, tone: 'live' };
}

function usedOn(c: CardDef): string {
  const u = c.usage;
  if (!u) return '';
  const b = c.published ?? c.draft;
  if (b.place === 'dashboard') {
    const n = u.dashboards + (u.bankDashboard ? 1 : 0);
    return u.bankDashboard ? `On the bank’s Dashboard${u.dashboards ? ` and ${u.dashboards} people’s` : ''}` : n ? `On ${n} ${n === 1 ? 'person’s Dashboard' : 'people’s Dashboards'}` : 'On no Dashboard yet';
  }
  return u.layouts.length ? `On ${u.layouts.map((l) => l.name).join(', ')}` : 'On no layout yet';
}

function Tile({ c, onDelete }: { c: CardDef; onDelete: () => void }) {
  const b = c.published ?? c.draft;
  const st = status(c);
  const record = useMemo(() => sampleRecord(b), [b]);
  const ctx = { record, module: b.module, scope: 'bank' as const, me: null };
  return (
    <article className="su-card cb-tile" data-testid={`card-tile-${c.id}`}>
      <div className="cb-prev" aria-hidden="true"><CardView card={b} ctx={ctx} ghost /></div>
      <div className="cb-meta">
        <div className="cb-row"><b>{b.name || 'Untitled card'}</b><span className={`cb-st ${st.tone}`}>{st.text}</span></div>
        {b.description && <p>{b.description}</p>}
        <div className="cb-row cb-tags">
          <span className="cb-tag">{b.place === 'dashboard' ? <><LayoutDashboard size={12} aria-hidden="true" />Dashboard</> : <><LayoutTemplate size={12} aria-hidden="true" />{moduleName(b.module ?? '')}</>}</span>
          <span className="cb-tag"><CardIcon name={b.icon} size={12} />{TYPES[b.type].name}</span>
        </div>
        <p className="cb-used">{usedOn(c)}</p>
        <div className="cb-btns">
          {b.place === 'record' && c.published && <Link className="btn btn-ghost" to={`/setup/layouts/${b.module}`} title="Place it in Customise page layout">Place</Link>}
          <button type="button" className="btn btn-ghost danger" onClick={onDelete} aria-label={`Delete ${b.name}`} data-testid={`card-delete-${c.id}`}><Trash2 size={15} aria-hidden="true" /></button>
          <Link className="btn" to={`/setup/cards/${c.id}`} data-testid={`card-edit-${c.id}`}><Pencil size={14} aria-hidden="true" />Edit</Link>
        </div>
      </div>
    </article>
  );
}

function NewCard({ roles, taken, onClose, onMade }: { roles: string[]; taken: string[]; onClose: () => void; onMade: (c: CardDef) => void }) {
  const [place, setPlace] = useState<'record' | 'dashboard'>('record');
  const [module, setModule] = useState<CustomFieldModule>('contacts');
  const [type, setType] = useState<CardType>('list');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const can = (t: CardType) => place === 'record' || !RECORD_ONLY.includes(t);
  const make = async () => {
    setBusy(true); setErr('');
    try {
      const body = blankBody(type, place, place === 'record' ? module : null, roles);
      let name = `New ${TYPES[type].name.toLowerCase()}`; let n = 2;
      while (taken.some((t) => t.toLowerCase() === name.toLowerCase())) name = `New ${TYPES[type].name.toLowerCase()} ${n++}`;
      onMade(await cardsApi.create({ ...body, name }));
    } catch (e) { setErr(e instanceof Error ? e.message : 'The card could not be made.'); setBusy(false); }
  };
  return (
    <Dialog title="New card" onClose={onClose} wide testId="cards-new-dialog" foot={<>
      {err && <span className="err" role="alert">{err}</span>}
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn btn-primary" disabled={busy || !can(type)} onClick={make} data-testid="cards-new-make">Make the card</button>
    </>}>
      <div className="cb-q">
        <b>Where does it go?</b>
        <div className="cb-seg" role="group" aria-label="Where it goes">
          <button type="button" aria-pressed={place === 'record'} onClick={() => setPlace('record')} data-testid="new-place-record"><LayoutTemplate size={14} aria-hidden="true" />Record pages</button>
          <button type="button" aria-pressed={place === 'dashboard'} onClick={() => { setPlace('dashboard'); if (RECORD_ONLY.includes(type)) setType('list'); }} data-testid="new-place-dashboard"><LayoutDashboard size={14} aria-hidden="true" />The Dashboard</button>
        </div>
        {place === 'record' ? (
          <label className="cb-lab">Which module’s pages
            <select value={module} onChange={(e) => setModule(e.target.value as CustomFieldModule)} data-testid="new-module">
              {setupModules().map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
            </select>
          </label>
        ) : <p className="muted">It counts the records in each person’s view: their own, or the whole bank as far as their role reaches.</p>}
      </div>
      <div className="cb-q">
        <b>What kind of card?</b>
        <div className="cb-types">
          {CARD_TYPES.map((t) => (
            <button key={t} type="button" className="cb-type" aria-pressed={type === t} disabled={!can(t)} onClick={() => setType(t)} data-testid={`new-type-${t}`}
              title={can(t) ? undefined : 'Needs one record, so it can’t go on the Dashboard'}>
              <b>{TYPES[t].name}</b><span>{TYPES[t].text}</span><small>{can(t) ? TYPES[t].eg : 'Record pages only'}</small>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

function DeleteCard({ c, onClose, onDone }: { c: CardDef; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const b = c.published ?? c.draft;
  const u = c.usage;
  const where = [...(u?.layouts.map((l) => `${l.name} (${moduleName(l.module)})`) ?? []), ...(u?.bankDashboard ? ['the bank’s Dashboard'] : []), ...(u?.dashboards ? [`${u.dashboards} people’s Dashboards`] : [])];
  return (
    <Dialog title={`Delete “${b.name}”?`} onClose={onClose} testId="cards-delete-dialog" foot={<>
      {err && <span className="err" role="alert">{err}</span>}
      <button type="button" className="btn" onClick={onClose}>Keep it</button>
      <button type="button" className="btn btn-danger" disabled={busy} data-testid="cards-delete-confirm" onClick={async () => {
        setBusy(true);
        try { await cardsApi.remove(c.id); onDone(); } catch (e) { setErr(e instanceof Error ? e.message : 'It could not be deleted.'); setBusy(false); }
      }}>Delete the card</button>
    </>}>
      <p>{where.length ? <>It comes off {where.join(', ')}. Published layouts drop it the next time they are published.</> : 'It is not on any layout or Dashboard.'}</p>
      <p className="muted">This cannot be undone.</p>
    </Dialog>
  );
}

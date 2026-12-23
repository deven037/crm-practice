/** The builder's preview: the module's list, New form and record page with made-up records. Nothing here can be used. */
import { useState } from 'react';
import { showsAs, numbered, type StageKind } from '../../ownModule';
import { bankMoney as money } from '../../bankFormat';
import { ownIcon } from '../setup/moduleIcons';
import { type BField, type Builder, isMoney, lowFirst, sumField } from './builderLogic';
import { Crest } from './ModulesPage';

export const STAGE_COLOR: Record<StageKind, string> = { open: '#c98a12', good: '#1f9d63', bad: '#5a6272' };
const PEOPLE = ['Ravi Deshmukh', 'Meera Joshi', 'Sana Khan'];
const CUSTOMERS = ['Kavya Menon', 'Rohan Shetty', 'Isha Pawar'];

function sample(f: BField, i: number): string {
  const o = f.def.options ?? [];
  switch (f.def.type) {
    case 'dropdown': case 'multi': return o[i % (o.length || 1)] ?? 'First choice';
    case 'currency': return money((/rent|fee|charge/i.test(f.def.label) ? [2500, 4500, 9000] : [250000, 480000, 1200000])[i % 3]);
    case 'number': case 'formula': case 'rollup': return String([12, 24, 60][i % 3]);
    case 'date': return `1${4 + i} ${['Jan', 'Feb', 'Mar'][i % 3]} 2027`;
    case 'checkbox': return i % 2 ? 'No' : 'Yes';
    case 'lookup': return CUSTOMERS[i % 3];
    case 'auto': return `000${i + 1}`;
    case 'file': return 'Form.pdf';
    default: return f.meta.long ? 'A few lines of text' : ['Suresh Kale', 'Anita Rao', 'Vijay Shah'][i % 3];
  }
}

export function BuilderPreview({ b }: { b: Builder }) {
  const [tab, setTab] = useState<'list' | 'form' | 'record'>('list');
  const { m } = b, c = m.cfg, Icon = ownIcon(m.icon);
  const all = [...b.links, ...b.fields].filter((f) => f.def.label.trim());
  const nameOf = (i: number) => (m.by === 'number' ? numbered(m.format || 'A-0000', i + 1) : ['First example', 'Second example', 'Third example'][i]);
  const stage = (i: number) => { const s = m.stages[i % (m.stages.length || 1)]; return s ? <span className="mo-pill" style={{ ['--c' as string]: STAGE_COLOR[s.kind] }}><i />{s.name || 'Stage'}</span> : null; };
  const listed = all.filter((f) => f.meta.list).slice(0, 4), sum = sumField(m, b.fields.map((f) => f.def));
  const shows = showsAs(m), chips = (l: (string | false)[]) => l.filter(Boolean).map((x) => <span className="mo-chip" key={String(x)}>{x}</span>);
  return (
    <aside className="su-card mo-prev" aria-label="Preview" data-testid="module-preview">
      <div className="mo-ph"><h3>Preview</h3><div className="vseg" role="group" aria-label="Preview">{([['list', 'List'], ['form', 'New'], ['record', 'Record']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div></div>
      <div className="mo-mini"><span>{m.group}</span><span className="on"><Icon size={15} aria-hidden="true" />{m.name || 'Your module'}</span></div>
      {tab === 'list' && <>
        <div className="mo-chips">{chips([c.views && `All ${lowFirst(m.name) || 'records'}`, ...(shows.length > 1 ? shows.map((s) => s.replace(/^./, (x) => x.toUpperCase())) : []), c.filter && 'Filter', c.toolbox && 'ToolBox', c.export && 'Export'])}</div>
        {c.figures && sum && c.modes.page && <p className="mo-figs"><b>{sum.type === 'currency' ? money(/rent|fee|charge/i.test(b.fields.find((f) => f.def.key === sum.key)!.def.label) ? 16000 : 1930000) : 96}</b> {lowFirst(b.fields.find((f) => f.def.key === sum.key)!.def.label)}</p>}
        <div className="mo-tw"><table className="mo-pt"><thead><tr><th>{m.label || 'Name'}</th>{listed.map((f) => <th key={f.def.id}>{f.def.label}</th>)}{m.stages.length > 0 && <th>Stage</th>}</tr></thead>
          <tbody>{[0, 1, 2].map((i) => <tr key={i}><td><b>{nameOf(i)}</b></td>{listed.map((f) => <td key={f.def.id}>{sample(f, i)}</td>)}{m.stages.length > 0 && <td>{stage(i)}</td>}</tr>)}</tbody></table></div>
      </>}
      {tab === 'form' && <PreviewForm b={b} all={all} />}
      {tab === 'record' && <>
        <div className="mo-rh"><Crest def={m} /><div><h3>{nameOf(0)}</h3><span className="muted">{m.one || 'Record'}</span></div></div>
        {m.stages.length > 0 && <div className="mo-path">{m.stages.map((s, i) => <span key={i} className={i === 1 || m.stages.length === 1 ? 'now' : i < 1 ? 'done' : ''} style={{ ['--c' as string]: STAGE_COLOR[s.kind] }}>{s.name || 'Stage'}</span>)}</div>}
        <dl className="mo-dl">{all.map((f) => <div key={f.def.id}><dt>{f.def.label}</dt><dd>{sample(f, 0)}</dd></div>)}{c.owner !== 'none' && <div><dt>Owner</dt><dd>{c.owner === 'team' ? `${m.one || 'Record'} team` : PEOPLE[0]}</dd></div>}</dl>
        <div className="mo-chips" style={{ marginTop: 14 }}>{chips([c.next && 'Next step', c.tasks && 'Tasks', c.notes && 'Notes', c.docs && 'Documents', 'History'])}</div>
      </>}
    </aside>
  );
}

function PreviewForm({ b, all }: { b: Builder; all: BField[] }) {
  const { m } = b;
  const groups = new Map<string, BField[]>([['Basics', []]]);
  for (const f of all) { const k = m.cfg.split === 'one' ? 'Basics' : f.meta.section?.trim() || 'Basics'; groups.set(k, [...(groups.get(k) ?? []), f]); }
  const box = (label: string, need: boolean, text: string, key: string, long = false) => <div key={key} className={long ? 'full' : undefined}><span>{label}{need && <em> *</em>}</span><i className={long ? 'long' : undefined}>{text}</i></div>;
  return (
    <>
      {[...groups].map(([name, list], i) => (
        <div key={name}>
          {groups.size > 1 && <h4>{name}</h4>}
          <div className="mo-pf">
            {i === 0 && (m.by === 'number' ? box(m.label || 'Number', false, 'Given when you save', 'name') : box(m.label || 'Name', true, '', 'name'))}
            {list.map((f) => box(f.def.label, f.def.required, f.def.type === 'lookup' ? 'Search…' : isMoney(f.def.type) || !['dropdown', 'date', 'checkbox'].includes(f.def.type) ? f.meta.def ?? '' : f.def.type === 'dropdown' ? f.meta.def || 'Choose…' : f.def.type === 'date' ? (f.meta.def ? 'Today' : 'dd-mm-yyyy') : f.meta.def ? 'Yes' : 'No', f.def.id, f.meta.long))}
            {i === 0 && m.stages.length > 0 && box('Stage', false, m.stages[0].name, 'stage')}
            {i === 0 && m.cfg.owner !== 'none' && box('Owner', false, m.cfg.owner === 'team' ? `${m.one || 'Record'} team` : 'Ravi Deshmukh', 'owner')}
            {i === 0 && m.cfg.next && box('Next step', false, '', 'next')}
          </div>
        </div>
      ))}
    </>
  );
}

import { ChangeEvent, DragEvent, MouseEvent as ReactMouseEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Camera, Download, Eye, FileText, FolderOpen, Image as ImageIcon, Lock, MoreHorizontal, Pencil, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { oneOf } from '../../modules';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { classNames, formatDate } from '../../utils';
import { ApiError } from '../../data/apiFetch';
import {
  CHANGE_WHY, Doc, DocCategory, DocModule, KINDS, OTHER_ID, OpenDoc, allowedText, categoryCounts, categoryOf, cleanRename,
  extOf, groupOf, guessCategory, isImageKind, kindOf, problemWith, shouldShrink, sizeText, whoOpens,
} from './docLogic';
import { RecordDocs, deleteDoc, downloadDoc, listDocs, patchDoc, restoreDoc, uploadDoc } from './docApi';
import { shrinkPhoto } from './shrink';
import { DocPreview } from './DocPreview';
import { CatPill, DocThumb } from './docBits';

/** How many files show before the list scrolls. */
const LIST_ROWS = 5;

/**
 * The Documents card on a record page (design/v3/documents.html, decisions 1-8): add files by
 * dropping, choosing or taking a photo; restricted categories show as locked rows to people who
 * cannot open them; preview, rename, replace and delete with a 30-day restore.
 */

interface Uploading { key: number; name: string; size: number; was: number; share: number; phase: 'shrink' | 'up'; abort?: () => void }

let uploadKey = 0;
const EXT_ACCEPT: Record<string, string> = { pdf: '.pdf', jpg: '.jpg,.jpeg', png: '.png', webp: '.webp', docx: '.docx', xlsx: '.xlsx', csv: '.csv', txt: '.txt' };

export function DocumentsCard({ module, recordId, testId = 'record-card-files', title = 'Documents' }: { module: DocModule; recordId: string; testId?: string; title?: string }) {
  const { push } = useToast();
  const [data, setData] = useState<RecordDocs | null>(null);
  const [loadError, setLoadError] = useState('');
  const [uploads, setUploads] = useState<Uploading[]>([]);
  const [errs, setErrs] = useState<{ key: number; text: string }[]>([]);
  const [filter, setFilter] = useState('all');
  const [fresh, setFresh] = useState<string[]>([]);
  const [menu, setMenu] = useState('');
  const [preview, setPreview] = useState('');
  const [rename, setRename] = useState<{ id: string; name: string; categoryId: string; error: string; busy: boolean } | null>(null);
  const [undo, setUndo] = useState<{ doc: OpenDoc } | null>(null);
  const [over, setOver] = useState(false);
  /** Where the open ⋯ menu floats: it is fixed to the window so the scrolling list cannot cut it off. */
  const [menuAt, setMenuAt] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceFor = useRef('');
  const undoTimer = useRef<number>();
  const listRef = useRef<HTMLUListElement>(null);
  const kind = oneOf(module);

  const load = useCallback(() => {
    listDocs(module, recordId).then((d) => { setData(d); setLoadError(''); }, (e: Error) => setLoadError(e.message));
  }, [module, recordId]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

  // More than 5 files: the list shows 5 rows and scrolls. Rows differ in height, so the 5th row is measured.
  useLayoutEffect(() => {
    const fit = () => {
      const ul = listRef.current;
      if (!ul) return;
      const rows = ul.children as HTMLCollectionOf<HTMLElement>;
      if (rows.length <= LIST_ROWS) { ul.style.maxHeight = ''; ul.classList.remove('scrolls'); return; }
      const fifth = rows[LIST_ROWS - 1];
      ul.style.maxHeight = `${fifth.offsetTop + fifth.offsetHeight - rows[0].offsetTop + 2}px`;
      ul.classList.add('scrolls');
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  // Close the ⋯ menu on a click elsewhere or Escape.
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.dk-menu, .dk-more')) {
        if (e instanceof KeyboardEvent) document.getElementById(`dk-more-${menu}`)?.focus();
        setMenu('');
      }
    };
    // The menu floats, so it closes when the list or the page scrolls under it.
    const drop = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.dk-menu'))) setMenu(''); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', drop, true);
    window.addEventListener('resize', drop);
    return () => {
      document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', drop, true); window.removeEventListener('resize', drop);
    };
  }, [menu]);

  if (loadError && !data) return (
    <section className="card dk" data-testid={testId} aria-label={title}>
      <div className="dk-h"><h2>{title}</h2></div>
      <p className="dk-err" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{loadError}</span></p>
    </section>
  );
  if (!data) return (
    <section className="card dk" data-testid={testId} aria-label={title} aria-busy="true">
      <div className="dk-h"><h2>{title}</h2></div>
      <div className="dk-skel" aria-hidden="true"><i /><i /></div>
    </section>
  );

  const { settings, canAdd } = data;
  const docs = data.docs;
  const cats = settings.categories;
  const openDocs = docs.filter((d): d is OpenDoc => !d.locked);
  const bytes = openDocs.reduce((a, d) => a + (d.nameOnly ? 0 : d.size), 0);
  const counts = categoryCounts(docs);
  const usedCats = cats.filter((c) => counts.has(c.id));
  const shownFilter = filter !== 'all' && counts.has(filter) ? filter : 'all';
  const shown = shownFilter === 'all' ? docs : docs.filter((d) => d.categoryId === shownFilter);
  const accept = KINDS.filter((k) => settings.types.includes(k)).map((k) => EXT_ACCEPT[k]).join(',');
  const typeWords = allowedText(settings.types);

  const addErr = (text: string) => setErrs((e) => [...e.slice(-3), { key: ++uploadKey, text }]);
  const setUp = (key: number, patch: Partial<Uploading>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const dropUp = (key: number) => setUploads((u) => u.filter((x) => x.key !== key));

  async function addOne(file: File, free: { bytes: number }) {
    const early = problemWith({ name: file.name, size: shouldShrink(file, settings) ? 1 : file.size }, settings, Number.MAX_SAFE_INTEGER);
    if (early) return addErr(early);
    const key = ++uploadKey;
    let body: Blob = file;
    let name = file.name;
    let was = 0;
    setUploads((u) => [{ key, name, size: file.size, was: 0, share: 0, phase: shouldShrink(file, settings) ? 'shrink' : 'up' }, ...u]);
    if (shouldShrink(file, settings)) {
      const small = await shrinkPhoto(file);
      if (small) { body = small.blob; name = small.name; was = file.size; }
      setUp(key, { name, size: body.size, was, share: 0, phase: 'up' });
    }
    const late = problemWith({ name, size: body.size }, settings, free.bytes);
    if (late) { dropUp(key); return addErr(late); }
    free.bytes -= body.size;
    const up = uploadDoc({ module, recordId }, body, name, guessCategory(file.name, cats), (share) => setUp(key, { share }), was);
    setUp(key, { abort: up.abort });
    try {
      const { doc, freeBytes } = await up.done;
      setData((d) => (d ? { ...d, freeBytes, docs: [doc, ...d.docs] } : d));
      setFresh((f) => [...f, doc.id]);
    } catch (e) {
      if ((e as ApiError).code !== 'aborted') addErr((e as Error).message);
    } finally {
      dropUp(key);
    }
  }

  const addFiles = (files: FileList | File[] | null) => {
    if (!files || !canAdd) return;
    const free = { bytes: data.freeBytes };
    for (const f of Array.from(files)) void addOne(f, free);
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => { addFiles(e.target.files); e.target.value = ''; };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); };

  const replaceDoc = (doc: OpenDoc) => { replaceFor.current = doc.id; setMenu(''); replaceInput.current?.click(); };
  const onReplace = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const doc = openDocs.find((d) => d.id === replaceFor.current);
    if (!file || !doc) return;
    const problem = problemWith(file, settings, data.freeBytes + doc.size);
    if (problem) return addErr(problem);
    const key = ++uploadKey;
    setUploads((u) => [{ key, name: `Replacing ${doc.name}`, size: file.size, was: 0, share: 0, phase: 'up' }, ...u]);
    const up = uploadDoc({ replaceId: doc.id }, file, file.name, doc.categoryId, (share) => setUp(key, { share }));
    setUp(key, { abort: up.abort });
    try {
      const res = await up.done;
      setData((d) => (d ? { ...d, freeBytes: res.freeBytes, docs: d.docs.map((x) => (x.id === doc.id ? res.doc : x)) } : d));
      push('success', `Replaced “${doc.name}”.`);
    } catch (err) {
      if ((err as ApiError).code !== 'aborted') addErr((err as Error).message);
    } finally {
      dropUp(key);
    }
  };

  const changeCategory = async (doc: OpenDoc, categoryId: string) => {
    try {
      const next = await patchDoc(doc.id, { categoryId });
      setData((d) => (d ? { ...d, docs: d.docs.map((x) => (x.id === doc.id ? next : x)) } : d));
    } catch (e) {
      addErr((e as Error).message);
    }
  };

  const saveRename = async () => {
    if (!rename) return;
    const doc = openDocs.find((d) => d.id === rename.id);
    if (!doc) return;
    const name = cleanRename(rename.name, doc.name);
    if (!name) return setRename({ ...rename, error: 'Give the file a name.' });
    setRename({ ...rename, busy: true, error: '' });
    try {
      const next = await patchDoc(doc.id, { name, categoryId: rename.categoryId });
      setData((d) => (d ? { ...d, docs: d.docs.map((x) => (x.id === doc.id ? next : x)) } : d));
      setFresh((f) => f.filter((id) => id !== doc.id));
      setRename(null);
      push('success', 'Saved.');
    } catch (e) {
      setRename({ ...rename, busy: false, error: (e as Error).message });
    }
  };

  const remove = async (doc: OpenDoc) => {
    setMenu('');
    setPreview('');
    try {
      await deleteDoc(doc.id);
      setData((d) => (d ? { ...d, docs: d.docs.filter((x) => x.id !== doc.id) } : d));
      setUndo({ doc });
      window.clearTimeout(undoTimer.current);
      undoTimer.current = window.setTimeout(() => setUndo(null), 9000);
    } catch (e) {
      addErr((e as Error).message);
    }
  };
  const undoDelete = async () => {
    if (!undo) return;
    const { doc } = undo;
    setUndo(null);
    try {
      const back = await restoreDoc(doc.id);
      setData((d) => (d ? { ...d, docs: [back, ...d.docs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) } : d));
    } catch (e) {
      addErr((e as Error).message);
    }
  };

  const download = (doc: OpenDoc) => {
    setMenu('');
    downloadDoc(doc).catch((e: Error) => addErr(e.message));
  };

  const why = (verb: string) => `${CHANGE_WHY(kind)} ${verb}.`;
  const item = (label: string, Icon: typeof Eye, onClick: () => void, reason = '', danger = false) => (
    <button type="button" className={classNames('dk-it', danger && 'danger')} role="menuitem" disabled={!!reason} onClick={onClick}>
      <Icon size={16} aria-hidden="true" />
      <span className="t">{label}{reason ? <small>{reason}</small> : null}</span>
    </button>
  );

  const openMenu = (e: ReactMouseEvent<HTMLButtonElement>, id: string) => {
    if (menu === id) { setMenu(''); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const up = r.bottom + 290 > window.innerHeight && r.top > 290;
    setMenuAt({ top: up ? r.top - 4 : r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), up });
    setMenu(id);
  };

  // Rendered on the page body: the card's blur makes it the frame for fixed positions, which would misplace the menu.
  const menuFor = (d: OpenDoc) => createPortal(
    <div className={classNames('dk-menu dk-float', menuAt?.up && 'up')} role="menu" aria-label={`Actions for ${d.name}`}
      style={menuAt ? { top: menuAt.top, right: menuAt.right } : undefined}>
      {!d.nameOnly && item('Preview', Eye, () => { setMenu(''); setPreview(d.id); })}
      {!d.nameOnly && item('Download', Download, () => download(d))}
      {item('Rename or change category', Pencil, () => { setMenu(''); setRename({ id: d.id, name: d.name, categoryId: d.categoryId, error: '', busy: false }); }, d.canChange ? '' : why('change it'))}
      {!d.nameOnly && item('Replace with a new file', RefreshCw, () => replaceDoc(d), d.canChange ? '' : why('replace it'))}
      <hr />
      {item('Delete', Trash2, () => remove(d), d.canChange ? '' : why('delete it'), true)}
    </div>,
    document.body,
  );

  const moreBtn = (d: OpenDoc) => (
    <button type="button" id={`dk-more-${d.id}`} className="icon-btn dk-more" aria-haspopup="menu" aria-expanded={menu === d.id} aria-label={`More for ${d.name}`}
      onClick={(e) => openMenu(e, d.id)} data-testid="doc-more">
      <MoreHorizontal size={16} />
    </button>
  );

  const row = (d: Doc) => {
    const c = categoryOf(cats, d.categoryId) ?? categoryOf(settings.categories, OTHER_ID);
    if (d.locked) {
      return (
        <li key={d.id} className="dk-row locked" data-testid="doc-locked">
          <span className="dk-th"><DocThumb locked /></span>
          <div className="dk-dn">
            <span className="nm">Restricted document</span>
            <span className="mt"><CatPill c={c} /><span>Only {c?.restricted ? `${c.roleNames.join(', ') || 'some roles'} and whoever added it` : 'some people'} can open it</span><span>{formatDate(d.createdAt)}</span></span>
          </div>
          <div className="dk-da" />
        </li>
      );
    }
    if (d.nameOnly) {
      return (
        <li key={d.id} className="dk-row old" data-testid="doc-row">
          <span className="dk-th"><FileText size={20} aria-hidden="true" /></span>
          <div className="dk-dn">
            <span className="nm" title={d.name}>{d.name}</span>
            <span className="mt"><span>Only the name was kept: added before documents could be stored</span><span>{formatDate(d.createdAt)}</span></span>
          </div>
          <div className="dk-da">{moreBtn(d)}{menu === d.id && menuFor(d)}</div>
        </li>
      );
    }
    const isFresh = fresh.includes(d.id);
    const offered = cats.filter((x) => x.modules.includes(module));
    return (
      <li key={d.id} className={classNames('dk-row', isFresh && 'fresh')} data-testid="doc-row">
        <button type="button" className="dk-th" tabIndex={-1} aria-label={`Preview ${d.name}`} onClick={() => setPreview(d.id)}><DocThumb name={d.name} /></button>
        <div className="dk-dn">
          <button type="button" className="nm" title={d.name} onClick={() => setPreview(d.id)} data-testid="doc-name">{d.name}</button>
          <span className="mt">
            {isFresh && d.canChange ? (
              <>
                <label className="sr-only" htmlFor={`dk-cat-${d.id}`}>Category for {d.name}</label>
                <select id={`dk-cat-${d.id}`} value={d.categoryId} onChange={(e) => changeCategory(d, e.target.value)} data-testid="doc-category">
                  {offered.map((x) => <option key={x.id} value={x.id}>{x.name}{x.restricted ? ' (restricted)' : ''}</option>)}
                </select>
              </>
            ) : <CatPill c={c} />}
            <span>{sizeText(d.size)}</span>
            <span>{d.addedByName}, {formatDate(d.createdAt)}</span>
          </span>
        </div>
        <div className="dk-da">
          <button type="button" className="icon-btn dk-hide-s" aria-label={`Download ${d.name}`} title="Download" onClick={() => download(d)}><Download size={16} /></button>
          {moreBtn(d)}
          {menu === d.id && menuFor(d)}
        </div>
      </li>
    );
  };

  const upRow = (u: Uploading) => (
    <li key={`up-${u.key}`} className="dk-row" data-testid="doc-uploading">
      <span className="dk-th"><DocThumb name={u.name} /></span>
      <div className="dk-dn">
        <span className="nm">{u.name}</span>
        <div className={classNames('dk-bar', u.phase === 'shrink' && 'shrink')}><i style={{ width: `${u.phase === 'shrink' ? 35 : Math.round(u.share * 100)}%` }} /></div>
        <span className="mt"><span>{u.phase === 'shrink' ? `Shrinking the photo (${sizeText(u.size)})` : `Uploading ${sizeText(u.size)}${u.was ? `, shrunk from ${sizeText(u.was)}` : ''}, ${Math.round(u.share * 100)}%`}</span></span>
      </div>
      <div className="dk-da">
        {u.abort && <button type="button" className="icon-btn" aria-label={`Stop adding ${u.name}`} title="Stop" onClick={() => u.abort?.()}><X size={16} /></button>}
      </div>
    </li>
  );

  const prevList = openDocs.filter((d) => !d.nameOnly);
  const renaming = rename ? openDocs.find((d) => d.id === rename.id) : undefined;

  return (
    <section
      className={classNames('card dk', over && 'over')}
      data-testid={testId}
      aria-label={title}
      onDragOver={canAdd ? (e) => { e.preventDefault(); setOver(true); } : undefined}
      onDragLeave={canAdd ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); } : undefined}
      onDrop={canAdd ? onDrop : undefined}
    >
      <div className="dk-h">
        <h2>{title} <small>{docs.length} {docs.length === 1 ? 'file' : 'files'}{bytes && !docs.some((d) => 'locked' in d) ? ` · ${sizeText(bytes)}` : ''}</small></h2>
        {canAdd && (
          <>
            <button type="button" className="btn dk-phone" onClick={() => camera.current?.click()} data-testid="doc-camera"><Camera size={16} aria-hidden="true" /> Take photo</button>
            <button type="button" className="btn btn-primary" onClick={() => pick.current?.click()} data-testid="doc-add"><Upload size={16} aria-hidden="true" /> Add files</button>
          </>
        )}
        <input ref={pick} type="file" multiple hidden accept={accept} onChange={onPick} data-testid="doc-input" />
        <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={onPick} />
        <input ref={replaceInput} type="file" hidden accept={accept} onChange={onReplace} data-testid="doc-replace-input" />
      </div>

      {canAdd && (
        <div className={classNames('dk-drop', over && 'on')} role="button" tabIndex={0} aria-label="Add files: drop them here or choose them"
          onClick={() => pick.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.current?.click(); } }}>
          <span className="ico"><Upload size={20} aria-hidden="true" /></span>
          <span><b>Drop files here, or <u>choose files</u></b><small>{typeWords}<span className="dk-long">, up to {settings.maxFileMb} MB each{settings.shrinkPhotos ? '; phone photos are shrunk first' : ''}</span></small></span>
        </div>
      )}

      {errs.length > 0 && (
        <div className="dk-errs" role="alert">
          {errs.map((e) => (
            <div key={e.key} className="dk-err" data-testid="doc-error">
              <AlertTriangle size={16} aria-hidden="true" /><span>{e.text}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setErrs((x) => x.filter((y) => y.key !== e.key))}><X size={15} /></button>
            </div>
          ))}
        </div>
      )}

      {undo && (
        <div className="dk-undo" role="status" data-testid="doc-undo">
          <span>“{undo.doc.name}” deleted. Admins can restore it from Setup › Documents for 30 days.</span>
          <button type="button" className="btn" onClick={undoDelete}>Undo</button>
        </div>
      )}

      {usedCats.length > 1 && (
        <div className="dk-cats" role="group" aria-label="Show category">
          <button type="button" className={classNames('chip chip-filter', shownFilter === 'all' && 'active')} aria-pressed={shownFilter === 'all'} onClick={() => setFilter('all')}>All <small>{docs.length}</small></button>
          {usedCats.map((c) => (
            <button key={c.id} type="button" className={classNames('chip chip-filter', shownFilter === c.id && 'active')} aria-pressed={shownFilter === c.id} onClick={() => setFilter(c.id)}>
              {c.restricted && <Lock size={12} aria-hidden="true" />}{c.name} <small>{counts.get(c.id)}</small>
            </button>
          ))}
        </div>
      )}

      {uploads.length || shown.length ? (
        <ul ref={listRef} className="dk-list" aria-label={title} data-testid="doc-list">{uploads.map(upRow)}{shown.map(row)}</ul>
      ) : (
        <div className="dk-empty"><FolderOpen size={28} aria-hidden="true" /><b>No documents yet</b><span>{canAdd ? 'Drop files above or choose them.' : `Nobody has added a file to this ${kind} yet.`}</span></div>
      )}

      {preview && (
        <DocPreview
          docs={prevList}
          id={preview}
          categories={cats}
          kind={kind}
          onMove={setPreview}
          onClose={() => setPreview('')}
          onDownload={download}
          onReplace={replaceDoc}
          onDelete={remove}
          onOpened={load}
        />
      )}

      {rename && renaming && (
        <Modal title="Rename or change category" onClose={() => setRename(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setRename(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={rename.busy} onClick={saveRename} data-testid="doc-rename-save">Save</button>
          </>}>
          <form className="dk-form" onSubmit={(e) => { e.preventDefault(); void saveRename(); }}>
            <label htmlFor="dk-rename">Name</label>
            <div className="dk-sfx">
              <input id="dk-rename" autoFocus value={rename.name} maxLength={160} aria-invalid={!!rename.error} aria-describedby={rename.error ? 'dk-rename-err' : undefined}
                onChange={(e) => setRename({ ...rename, name: e.target.value, error: '' })} data-testid="doc-rename-input" />
            </div>
            {rename.error && <p id="dk-rename-err" className="dk-field-err" role="alert">{rename.error}</p>}
            {!renaming.nameOnly && (
              <>
                <label htmlFor="dk-rename-cat">Category</label>
                <select id="dk-rename-cat" value={rename.categoryId} onChange={(e) => setRename({ ...rename, categoryId: e.target.value })}>
                  {cats.filter((x) => x.modules.includes(module)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.restricted ? ' (restricted)' : ''}</option>)}
                </select>
                <p className="dk-hint">{whoOpens(categoryOf(cats, rename.categoryId))} can open it.</p>
              </>
            )}
          </form>
        </Modal>
      )}
    </section>
  );
}

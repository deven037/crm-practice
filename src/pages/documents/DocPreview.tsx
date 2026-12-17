import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Lock, RefreshCw, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { formatDate, formatDateTime } from '../../utils';
import { DocCategory, OpenDoc, categoryOf, groupOf, previewOf, sizeText, whoOpens } from './docLogic';
import { fetchContent } from './docApi';
import { CatPill, DocThumb } from './docBits';

/**
 * A file's preview (design/v3/documents.html): the picture, the PDF or the text on the left; what
 * it is, who can open it and its history on the right. Arrow keys move between the record's files.
 */
export function DocPreview({ docs, id, categories, kind, onMove, onClose, onDownload, onReplace, onDelete, onOpened }: {
  docs: OpenDoc[]; id: string; categories: DocCategory[]; kind: string;
  onMove: (id: string) => void; onClose: () => void; onDownload: (d: OpenDoc) => void; onReplace: (d: OpenDoc) => void; onDelete: (d: OpenDoc) => void;
  /** A restricted file was opened: its history gained a line. */
  onOpened?: () => void;
}) {
  const at = Math.max(0, docs.findIndex((d) => d.id === id));
  const d = docs[at];
  const [content, setContent] = useState<{ id: string; url?: string; text?: string; error?: string } | null>(null);
  const shows = d ? previewOf(d) : 'none';

  useEffect(() => {
    if (!d || shows === 'none' || shows === 'gone') { setContent(null); return; }
    let url = '';
    let live = true;
    setContent(null);
    fetchContent(d.id).then(
      async (blob) => {
        if (!live) return;
        if (categoryOf(categories, d.categoryId)?.restricted) onOpened?.();
        if (shows === 'text') {
          const text = await blob.text();
          if (live) setContent({ id: d.id, text: text.length > 20000 ? `${text.slice(0, 20000)}\n…` : text });
        } else {
          url = URL.createObjectURL(blob);
          setContent({ id: d.id, url });
        }
      },
      (e: Error) => live && setContent({ id: d.id, error: e.message }),
    );
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [d?.id, d?.updatedAt, shows]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea')) return;
      if (e.key === 'ArrowRight' && at < docs.length - 1) onMove(docs[at + 1].id);
      if (e.key === 'ArrowLeft' && at > 0) onMove(docs[at - 1].id);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [at, docs, onMove]);

  if (!d) return null;
  const c = categoryOf(categories, d.categoryId);
  const ready = content?.id === d.id ? content : null;
  const g = groupOf(d.name);

  const view = () => {
    if (shows === 'none') return (
      <div className="dk-pv-note"><span className="dk-th big"><DocThumb name={d.name} /></span><b>{g.name} files can’t be shown here</b><span>Download it to open it on your device.</span>
        <button type="button" className="btn btn-primary" onClick={() => onDownload(d)}><Download size={16} aria-hidden="true" /> Download</button></div>
    );
    if (!ready) return <div className="dk-pv-note" aria-busy="true"><span className="dk-spin" aria-hidden="true" /><span>Opening…</span></div>;
    if (ready.error) return <div className="dk-pv-note" role="alert"><b>It didn’t open</b><span>{ready.error}</span></div>;
    if (shows === 'image') return <img src={ready.url} alt={d.name} data-testid="doc-preview-image" />;
    if (shows === 'pdf') return <iframe src={ready.url} title={d.name} data-testid="doc-preview-pdf" />;
    return <pre className="dk-pv-text" data-testid="doc-preview-text">{ready.text}</pre>;
  };

  const history = [...d.history].reverse().some((h) => h.text.startsWith('Added')) ? d.history : [...d.history, { at: d.createdAt, by: d.addedByName, text: `Added by ${d.addedByName}` }];

  return (
    <Modal title={d.name} onClose={onClose} wide
      footer={
        <div className="dk-pv-f">
          <button type="button" className="icon-btn" aria-label="Previous file" disabled={at === 0} onClick={() => onMove(docs[at - 1].id)}><ChevronLeft size={18} /></button>
          <span className="dk-pv-n">{at + 1} of {docs.length}</span>
          <button type="button" className="icon-btn" aria-label="Next file" disabled={at === docs.length - 1} onClick={() => onMove(docs[at + 1].id)}><ChevronRight size={18} /></button>
          <span className="dk-gap" />
          {d.canChange && <button type="button" className="btn" onClick={() => onDelete(d)} data-testid="doc-preview-delete"><Trash2 size={15} aria-hidden="true" /> Delete</button>}
          {d.canChange && <button type="button" className="btn" onClick={() => onReplace(d)}><RefreshCw size={15} aria-hidden="true" /> Replace</button>}
          <button type="button" className="btn btn-primary" onClick={() => onDownload(d)} data-testid="doc-preview-download"><Download size={15} aria-hidden="true" /> Download</button>
        </div>
      }>
      <div className="dk-pv" data-testid="doc-preview">
        <div className="dk-pv-view">{view()}</div>
        <aside className="dk-pv-side">
          <dl className="dk-kv">
            <dt>Category</dt><dd><CatPill c={c} /></dd>
            <dt>Size</dt><dd>{sizeText(d.size)}</dd>
            <dt>Type</dt><dd>{g.name}</dd>
            <dt>Added</dt><dd>{d.addedByName}, {formatDate(d.createdAt)}</dd>
            <dt>Who can open</dt><dd>{whoOpens(c)}</dd>
          </dl>
          {c?.restricted && <p className="dk-locknote"><Lock size={14} aria-hidden="true" /> Restricted: each time someone opens it, it is written in its history and the audit log.</p>}
          <div>
            <h3 className="dk-sub">History</h3>
            <ul className="dk-hist">
              {history.map((h, i) => <li key={i}><span>{h.text}<small>{formatDateTime(h.at)}</small></span></li>)}
            </ul>
          </div>
          <p className="dk-hint">Files on this {kind}: use ← and → to move between them.</p>
        </aside>
      </div>
    </Modal>
  );
}

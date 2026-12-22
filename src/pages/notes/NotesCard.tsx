import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { AlertTriangle, AtSign, Link2, MoreHorizontal, Pencil, Send, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../auth/AuthContext';
import { classNames, formatDateTime, timeAgo } from '../../utils';
import { MentionInput } from './MentionInput';
import { Note, RecordNotes, addNote, deleteNote, editNote, listNotes } from './noteApi';
import { NoteModule, andList, initials, noteFromHash, segments } from './noteLogic';

/**
 * The Notes card on a record page (design/v3/mentions.html, decisions 1-4): write a note, name
 * colleagues with @, see the notes that mention you, and edit or delete your own. Opening a
 * mention from the bell lands here with the note highlighted (#note-<id> in the address).
 */

const SINGULAR: Record<NoteModule, string> = {
  leads: 'lead', contacts: 'contact', accounts: 'account', deals: 'deal', quotes: 'quote', products: 'product', campaigns: 'campaign',
};

interface Editing { id: string; text: string; picked: string[] }

export function NotesCard({ module, recordId, recordName, testId = 'record-card-notes' }: { module: NoteModule; recordId: string; recordName?: string; testId?: string }) {
  const { push } = useToast();
  const { user } = useAuth();
  const { hash } = useLocation();
  const [data, setData] = useState<RecordNotes | null>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Editing | null>(null);
  const [menu, setMenu] = useState('');
  const [menuAt, setMenuAt] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const [del, setDel] = useState<Note | null>(null);
  const [fresh, setFresh] = useState('');
  const [flash, setFlash] = useState('');
  const editArea = useRef<HTMLTextAreaElement>(null);
  const editingId = edit?.id;
  // Edit puts the caret at the end of the note, ready to type.
  useEffect(() => {
    const a = editArea.current;
    if (!editingId || !a) return;
    a.focus();
    a.setSelectionRange(a.value.length, a.value.length);
  }, [editingId]);
  const kind = SINGULAR[module];

  const load = useCallback(() => {
    listNotes(module, recordId).then((d) => { setData(d); setLoadError(''); }, (e: Error) => setLoadError(e.message));
  }, [module, recordId]);
  useEffect(() => { setData(null); load(); }, [load]);

  // Opened from the bell: scroll to the note and highlight it once.
  const target = noteFromHash(hash);
  useEffect(() => {
    if (!target || !data) return;
    const el = document.getElementById(`note-${target}`);
    if (!el) {
      if (!data.notes.some((n) => n.id === target)) push('info', 'That note was deleted.');
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlash(target);
    const t = window.setTimeout(() => setFlash(''), 2200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, !!data]);

  // The ⋯ menu floats over the page; it closes on a click elsewhere, Escape or scrolling.
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.nt-menu, .nt-more')) {
        if (e instanceof KeyboardEvent) document.getElementById(`nt-more-${menu}`)?.focus();
        setMenu('');
      }
    };
    const drop = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.nt-menu'))) setMenu(''); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', drop, true);
    window.addEventListener('resize', drop);
    return () => {
      document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', drop, true); window.removeEventListener('resize', drop);
    };
  }, [menu]);

  const shell = (body: JSX.Element, busyCard = false) => (
    <section className="card nt" data-testid={testId} aria-labelledby={`nt-h-${recordId}`} aria-busy={busyCard || undefined}>
      <div className="nt-h"><h2 id={`nt-h-${recordId}`}>Notes{data ? <small>{data.notes.length}</small> : null}</h2></div>
      {body}
    </section>
  );
  if (loadError && !data) return shell(<p className="nt-err" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{loadError}</span></p>);
  if (!data) return shell(<div className="nt-skel" aria-hidden="true"><i /><i /></div>, true);

  const notes = data.notes;
  const told = (names: string[]) => (names.length ? ` ${andList(names)} ${names.length === 1 ? 'is' : 'are'} told in the bell.` : '');

  const post = async () => {
    const text = draft.trim();
    if (!text) { document.getElementById(`nt-new-${recordId}`)?.focus(); push('error', 'Write something first.'); return; }
    setBusy(true);
    try {
      const r = await addNote(module, recordId, text, picked);
      setData((d) => (d ? { ...d, notes: [r.note, ...d.notes] } : d));
      setDraft(''); setPicked([]);
      setFresh(r.note.id);
      push('success', `Note added.${told(r.told)}`);
    } catch (e) {
      push('error', (e as Error).message || 'The note wasn’t saved. Check your connection and try again.');
    }
    setBusy(false);
  };

  const saveEdit = async () => {
    if (!edit) return;
    const text = edit.text.trim();
    if (!text) { push('error', 'A note can’t be empty. Delete it instead.'); return; }
    setBusy(true);
    try {
      const r = await editNote(edit.id, text, edit.picked);
      setData((d) => (d ? { ...d, notes: d.notes.map((n) => (n.id === r.note.id ? r.note : n)) } : d));
      const id = edit.id;
      setEdit(null);
      window.setTimeout(() => document.getElementById(`nt-more-${id}`)?.focus());
      push('success', !r.changed ? 'No changes.' : r.told.length ? `Saved. ${andList(r.told)} ${r.told.length === 1 ? 'is' : 'are'} told now.` : 'Saved.');
    } catch (e) {
      push('error', (e as Error).message || 'The change wasn’t saved.');
    }
    setBusy(false);
  };

  const doDelete = async () => {
    if (!del) return;
    const gone = del;
    setBusy(true);
    try {
      await deleteNote(gone.id);
      setData((d) => (d ? { ...d, notes: d.notes.filter((n) => n.id !== gone.id) } : d));
      setDel(null);
      push('success', 'Note deleted.');
    } catch (e) {
      push('error', (e as Error).message || 'The note wasn’t deleted.');
    }
    setBusy(false);
  };

  const copyLink = (n: Note) => {
    setMenu('');
    const url = `${window.location.origin}/${module}/${recordId}#note-${n.id}`;
    navigator.clipboard?.writeText(url).then(
      () => push('success', `Link copied. It opens ${recordName ?? `this ${kind}`} with this note highlighted.`),
      () => push('error', 'The link couldn’t be copied.'),
    );
  };

  const openMenu = (id: string, btn: HTMLElement) => {
    if (menu === id) { setMenu(''); return; }
    const r = btn.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < 170;
    setMenuAt({ top: up ? r.top - 4 : r.bottom + 4, right: window.innerWidth - r.right, up });
    setMenu(id);
  };

  const menuNote = notes.find((n) => n.id === menu);
  const menuItem = (onClick: () => void, Icon: typeof Pencil, text: string, why?: string, test?: string) => (
    <button type="button" role="menuitem" className="nt-it" disabled={!!why} onClick={onClick} data-testid={test}>
      <Icon size={16} aria-hidden="true" /><span>{text}{why && <small>{why}</small>}</span>
    </button>
  );

  return (
    <section className="card nt" data-testid={testId} aria-labelledby={`nt-h-${recordId}`}>
      <div className="nt-h"><h2 id={`nt-h-${recordId}`}>Notes<small>{notes.length}</small></h2></div>
      {data.canAdd && (
        <MentionInput
          module={module} recordId={recordId} value={draft} picked={picked}
          onChange={(v, p) => { setDraft(v); setPicked(p); }}
          onSubmit={post}
          label={`Add a note about ${recordName ?? `this ${kind}`}`}
          placeholder="Add a note… type @ to mention someone"
          disabled={busy}
          testId="note-input"
          className="nt-new"
        >
          <button type="button" className="btn btn-primary contacts-primary" disabled={busy} onClick={post} data-testid="add-note-btn"><Send size={14} aria-hidden="true" /> Add note</button>
        </MentionInput>
      )}
      {notes.length === 0 && <p className="muted nt-none">No notes yet.{data.canAdd ? ' Write what happened, and type @ to ask a colleague.' : ''}</p>}
      {notes.length > 0 && (
        <ul className="nt-list" aria-label="Notes">
          {notes.map((n) => {
            const forMe = !!user && n.mentions.includes(user.id);
            const editing = edit?.id === n.id;
            return (
              <li key={n.id} id={`note-${n.id}`} className={classNames('nt-note', forMe && 'forme', fresh === n.id && 'popin', flash === n.id && 'flash')} data-testid="note">
                <span className="nt-av" aria-hidden="true">{n.authorName ? initials(n.authorName) : <AtSign size={14} />}</span>
                <div className="nt-body">
                  <div className="nt-who">
                    <b>{n.authorName || 'Note'}</b>
                    <small title={formatDateTime(n.createdAt)}>{timeAgo(n.createdAt)}{n.editedAt ? ' · edited' : ''}</small>
                    {forMe && <span className="nt-tag"><AtSign size={12} aria-hidden="true" /> Mentioned you</span>}
                  </div>
                  {editing ? (
                    <MentionInput
                      module={module} recordId={recordId} value={edit.text} picked={edit.picked}
                      onChange={(v, p) => setEdit({ ...edit, text: v, picked: p })}
                      onSubmit={saveEdit}
                      onCancel={() => setEdit(null)}
                      label="Edit the note" rows={3} disabled={busy} className="nt-edit" areaRef={editArea} alreadyTold={n.mentions}
                    >
                      <button type="button" className="btn" disabled={busy} onClick={() => setEdit(null)}>Cancel</button>
                      <button type="button" className="btn btn-primary" disabled={busy} onClick={saveEdit} data-testid="save-note-btn">Save</button>
                    </MentionInput>
                  ) : (
                    <p className="nt-tx">{segments(n.text, n.mentioned).map((s, i) => ('mention' in s
                      ? <span key={i} className={classNames('mn-chip', s.id === user?.id && 'me')}>{s.mention}</span>
                      : <span key={i}>{s.text}</span>))}</p>
                  )}
                </div>
                {!editing && (
                  <button
                    type="button" id={`nt-more-${n.id}`} className="icon-btn nt-more" aria-haspopup="menu" aria-expanded={menu === n.id}
                    aria-label={`More for ${n.authorName ? `${n.authorName}’s` : 'this'} note`} data-testid="note-more"
                    onClick={(e) => openMenu(n.id, e.currentTarget)}
                  ><MoreHorizontal size={16} aria-hidden="true" /></button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {menuNote && menuAt && createPortal(
        <div className={classNames('nt-menu', menuAt.up && 'up')} role="menu" aria-label="Note actions" style={{ top: menuAt.top, right: menuAt.right }}>
          {menuItem(() => { setMenu(''); setEdit({ id: menuNote.id, text: menuNote.text, picked: menuNote.mentions }); }, Pencil, 'Edit', menuNote.editWhy, 'note-edit')}
          {menuItem(() => copyLink(menuNote), Link2, 'Copy link to this note')}
          <hr />
          {menuItem(() => { setMenu(''); setDel(menuNote); }, Trash2, 'Delete', menuNote.deleteWhy, 'note-delete')}
        </div>,
        document.body,
      )}
      {del && (
        <Modal
          title={`Delete ${del.authorId === user?.id ? 'your' : del.authorName ? `${del.authorName}’s` : 'this'} note?`}
          onClose={() => setDel(null)}
          footer={<>
            <button type="button" className="btn btn-ghost" onClick={() => setDel(null)}>Keep it</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={doDelete} data-testid="confirm-delete-note-btn"><Trash2 size={15} aria-hidden="true" /> Delete</button>
          </>}
        >
          <p>It disappears from {recordName ?? `this ${kind}`} for everyone.{del.mentioned.length ? ` ${andList(del.mentioned.map((p) => p.name))} keep${del.mentioned.length === 1 ? 's' : ''} the mention in the bell, marked “This note was deleted”.` : ''}</p>
        </Modal>
      )}
    </section>
  );
}

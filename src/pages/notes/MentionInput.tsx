import { KeyboardEvent, ReactNode, RefObject, useEffect, useId, useRef, useState } from 'react';
import { AtSign, Bell, Lock } from 'lucide-react';
import { classNames } from '../../utils';
import { COUNT_FROM, MAX_MENTIONS, MAX_NOTE, Person, atQuery, initials, insertMention, matchPeople, stillNamed } from './noteLogic';
import { listPeople } from './noteApi';

/**
 * A text box where typing @ offers the people who can open the record (design/v3/mentions.html,
 * decision 2). Up and Down move, Enter or Tab picks, Escape closes. People who can't open the
 * record are listed greyed with the reason and can't be picked. Below the box, "Will tell" names
 * who the note reaches before it is posted.
 */

interface Props {
  module: string;
  recordId: string;
  value: string;
  picked: string[];
  onChange: (value: string, picked: string[]) => void;
  /** Ctrl+Enter. */
  onSubmit?: () => void;
  /** Escape when no list is open. */
  onCancel?: () => void;
  label: string;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  /** Mentions off (a ticket reply the customer sees): a plain text box. */
  mentions?: boolean;
  testId?: string;
  maxLength?: number;
  areaRef?: RefObject<HTMLTextAreaElement>;
  className?: string;
  /** Buttons on the tools row, after the @ button. */
  children?: ReactNode;
  /** In an edit: people the note already told, who are not told again (decision 4). */
  alreadyTold?: string[];
}

interface Pop { q: string; start: number; active: string }

export function MentionInput({
  module, recordId, value, picked, onChange, onSubmit, onCancel, label, placeholder, rows = 3, disabled, mentions = true,
  testId, maxLength = MAX_NOTE, areaRef, className, children, alreadyTold = [],
}: Props) {
  const own = useRef<HTMLTextAreaElement>(null);
  const area = areaRef ?? own;
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pop, setPop] = useState<Pop | null>(null);
  const listId = useId();
  const caretTo = useRef<number | null>(null);

  // The list loads the first time someone types @.
  const wantPeople = mentions && (pop !== null || picked.length > 0);
  useEffect(() => {
    if (!wantPeople || people) return;
    let live = true;
    listPeople(module, recordId).then((p) => live && setPeople(p), () => live && setFailed(true));
    return () => { live = false; };
  }, [wantPeople, people, module, recordId]);

  useEffect(() => {
    if (caretTo.current === null || !area.current) return;
    area.current.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  });

  const shown = pop && people ? matchPeople(people, pop.q) : [];
  const pickable = shown.filter((p) => p.canSee);
  const active = pop && pickable.some((p) => p.id === pop.active) ? pop.active : pickable[0]?.id ?? '';
  const named = people ? stillNamed(value, picked, people) : [];
  const told = named.filter((id) => !alreadyTold.includes(id));
  const open = !!pop && mentions;

  const look = (text: string, caret: number) => {
    if (!mentions) return setPop(null);
    const found = atQuery(text, caret);
    setPop(found ? { ...found, active: pop?.active ?? '' } : null);
  };

  const pick = (p: Person) => {
    if (!pop || !p.canSee || !area.current) return;
    const caret = area.current.selectionStart ?? value.length;
    const next = insertMention(value, pop.start, caret, p.name);
    caretTo.current = next.caret;
    onChange(next.value, picked.includes(p.id) ? picked : [...picked, p.id]);
    setPop(null);
    area.current.focus();
  };

  const startAt = () => {
    const ta = area.current;
    if (!ta) return;
    const pos = ta.selectionStart ?? value.length;
    const before = value.slice(0, pos);
    const space = before && !/\s$/.test(before) ? ' ' : '';
    const next = `${before}${space}@${value.slice(pos)}`;
    caretTo.current = pos + space.length + 1;
    onChange(next, picked);
    setPop({ q: '', start: pos + space.length, active: '' });
    ta.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!pickable.length) return;
        const i = pickable.findIndex((p) => p.id === active);
        const next = pickable[(i + (e.key === 'ArrowDown' ? 1 : -1) + pickable.length) % pickable.length];
        setPop({ ...pop!, active: next.id });
        document.getElementById(`${listId}-${next.id}`)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && active) {
        e.preventDefault();
        pick(pickable.find((p) => p.id === active)!);
        return;
      }
      if (e.key === 'Escape') {
        // Closes the list only, not the panel or dialog around it.
        e.preventDefault();
        e.stopPropagation();
        setPop(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onSubmit) { e.preventDefault(); onSubmit(); return; }
    if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); }
  };

  const over = named.length > MAX_MENTIONS;
  return (
    <div className={classNames('mn-box', className)}>
      <textarea
        ref={area}
        className="input mn-area"
        value={value}
        rows={rows}
        maxLength={maxLength + 200}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={label}
        data-testid={testId}
        role={mentions ? 'combobox' : undefined}
        aria-autocomplete={mentions ? 'list' : undefined}
        aria-expanded={mentions ? open : undefined}
        aria-controls={mentions && open ? listId : undefined}
        aria-activedescendant={open && active ? `${listId}-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value, picked); look(e.target.value, e.target.selectionStart ?? e.target.value.length); }}
        onKeyDown={onKey}
        onKeyUp={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') look(value, e.currentTarget.selectionStart ?? 0); }}
        onClick={(e) => look(value, e.currentTarget.selectionStart ?? 0)}
        onBlur={() => window.setTimeout(() => setPop(null), 120)}
      />
      {open && (
        <div className="mn-pop" id={listId} role="listbox" aria-label="People to mention" data-testid="mention-list">
          {!people && !failed && <div className="mn-none">Loading people…</div>}
          {failed && <div className="mn-none">The list of people didn’t load. Try again in a moment.</div>}
          {people && shown.length === 0 && <div className="mn-none">Nobody called “{pop!.q}” works at the bank.</div>}
          {people && shown.length > 0 && <div className="mn-grp">Mention someone · they are told in their bell</div>}
          {shown.map((p) => (
            <div
              key={p.id}
              id={`${listId}-${p.id}`}
              role="option"
              className="mn-opt"
              aria-selected={p.id === active}
              aria-disabled={!p.canSee || undefined}
              data-testid="mention-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(p)}
            >
              <span className="mn-av" aria-hidden="true">{initials(p.name)}</span>
              <span className="mn-t">
                <b>{p.name}</b>
                <small>{p.canSee ? [p.role, p.branch].filter(Boolean).join(' · ') : p.why}</small>
              </span>
              {!p.canSee && <Lock size={14} aria-hidden="true" />}
            </div>
          ))}
        </div>
      )}
      {mentions && (
        <div className="mn-tools">
          <span className={classNames('mn-will', over && 'bad')} data-testid="mention-will" aria-live="polite">
            {over
              ? <><Bell size={14} aria-hidden="true" /><span>{`Up to ${MAX_MENTIONS} people per note`}</span></>
              : told.length > 0
              ? <><Bell size={14} aria-hidden="true" /><span>Will tell</span>{told.map((id) => <span key={id} className="mn-chip">@{people!.find((p) => p.id === id)!.name}</span>)}</>
              : named.length > 0
              ? <><Bell size={14} aria-hidden="true" /><span>No one new to tell</span></>
              : <><AtSign size={14} aria-hidden="true" /><span>Type @ to tell a colleague</span></>}
          </span>
          {value.length > COUNT_FROM && <span className={classNames('mn-count', value.length > maxLength && 'bad')}>{value.length} / {maxLength}</span>}
          <button type="button" className="btn btn-ghost mn-at" disabled={disabled} onClick={startAt} aria-label="Mention someone" title="Mention someone">
            <AtSign size={15} aria-hidden="true" />
          </button>
          {children}
        </div>
      )}
    </div>
  );
}

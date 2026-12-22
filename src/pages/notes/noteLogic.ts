/**
 * Notes with @mentions (design/v3/mentions.html): the pure parts of the @ picker and of showing
 * a note's mentions. The server decides who is really told (server/src/notes.ts).
 */

export const NOTE_MODULES = ['leads', 'contacts', 'accounts', 'deals', 'quotes', 'products', 'campaigns'] as const;
export type NoteModule = (typeof NOTE_MODULES)[number];
export const isNoteModule = (m: string): m is NoteModule => (NOTE_MODULES as readonly string[]).includes(m);

export const MAX_NOTE = 2000;
export const MAX_MENTIONS = 10;
/** The count shows once a note is this close to the limit. */
export const COUNT_FROM = MAX_NOTE - 200;

export interface Person { id: string; name: string; role: string; branch: string; canSee: boolean; why?: string }

/** The word being typed after @ when the caret sits in one: "@sun" or "@Sunita P". */
export function atQuery(value: string, caret: number): { q: string; start: number } | null {
  const before = value.slice(0, caret);
  const m = before.match(/(^|\s)@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/);
  return m ? { q: m[2], start: before.length - m[2].length - 1 } : null;
}

/** People whose name (or a word of it) starts with what was typed; those who can open the record first. */
export function matchPeople(people: Person[], q: string, limit = 7): Person[] {
  const s = q.trim().toLowerCase();
  return people
    .filter((p) => !s || p.name.toLowerCase().startsWith(s) || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(s)))
    .sort((a, b) => Number(b.canSee) - Number(a.canSee))
    .slice(0, limit);
}

/** Puts "@Name " where the @word was (one space after it) and says where the caret goes. */
export function insertMention(value: string, start: number, caret: number, name: string): { value: string; caret: number } {
  const rest = value.slice(caret);
  const next = `${value.slice(0, start)}@${name}${/^\s/.test(rest) ? '' : ' '}${rest}`;
  return { value: next, caret: start + name.length + 2 };
}

/** The picked people still written as @Name in the text: they are the ones told. */
export function stillNamed(text: string, picked: string[], people: { id: string; name: string }[]): string[] {
  return picked.filter((id) => {
    const p = people.find((x) => x.id === id);
    return !!p && text.includes(`@${p.name}`);
  });
}

export type Segment = { text: string } | { mention: string; id: string };

/** Splits a note into plain text and mention chips, for the people it really mentions. */
export function segments(text: string, mentioned: { id: string; name: string }[]): Segment[] {
  const names = [...mentioned].sort((a, b) => b.name.length - a.name.length);
  const out: Segment[] = [];
  let rest = text;
  while (rest) {
    let best: { at: number; p: { id: string; name: string } } | null = null;
    for (const p of names) {
      const at = rest.indexOf(`@${p.name}`);
      if (at >= 0 && (!best || at < best.at)) best = { at, p };
    }
    if (!best) { out.push({ text: rest }); break; }
    if (best.at > 0) out.push({ text: rest.slice(0, best.at) });
    out.push({ mention: `@${best.p.name}`, id: best.p.id });
    rest = rest.slice(best.at + best.p.name.length + 1);
  }
  return out;
}

/** "Sunita Pawar", "Sunita Pawar and Ravi Kumar", "A, B and C". */
export const andList = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';

/** The note an address points at: /contacts/contact-1#note-abc → abc. */
export const noteFromHash = (hash: string) => (hash.startsWith('#note-') ? decodeURIComponent(hash.slice(6)) : '');

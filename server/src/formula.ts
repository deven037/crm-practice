/**
 * The bank's formula language, shared by formula fields, validation and stage rules, and the
 * Setup tester. Parsed into a small tree and evaluated by walking it: no eval, no access to
 * anything except the values handed in. Copied to src/pages/setup/formula.ts: keep in step.
 *
 *   ROUND(Amount * (Rate / 1200) / (1 - (1 + Rate / 1200) ^ -Tenure), 0)
 *   IF(AND(Stage = "Sanctioned", LTV > 80), "Too high", "OK")
 *
 * Values are numbers, text, true/false, dates (ISO text) or blank (null). Blank in arithmetic gives blank,
 * division by zero gives blank, so a half-filled record shows an empty value rather than an error.
 */

export type FormulaValue = number | string | boolean | null;

export type FormulaNode =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; name: string; pos: number }
  | { t: 'neg'; a: FormulaNode }
  | { t: 'bin'; op: string; a: FormulaNode; b: FormulaNode }
  | { t: 'call'; fn: string; args: FormulaNode[]; pos: number };

export class FormulaError extends Error {
  constructor(message: string, public pos: number) {
    super(message);
  }
}

export const MAX_FORMULA_LENGTH = 2000;
const MAX_DEPTH = 60;

/** name: [min args, max args] */
export const FUNCTIONS: Record<string, [number, number]> = {
  IF: [2, 3], AND: [1, 20], OR: [1, 20], NOT: [1, 1], ROUND: [1, 2], ABS: [1, 1], MIN: [1, 20], MAX: [1, 20],
  LEN: [1, 1], UPPER: [1, 1], LOWER: [1, 1], CONCAT: [1, 20], CONTAINS: [2, 2], ISBLANK: [1, 1], BLANKVALUE: [2, 2],
  TODAY: [0, 0], DAYS: [2, 2], YEAR: [1, 1], MONTH: [1, 1],
};

type Tok = { k: 'num' | 'str' | 'id' | 'op' | '(' | ')' | ','; v: string; pos: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i));
      if (!m) throw new FormulaError(`Unexpected "${c}"`, i);
      out.push({ k: 'num', v: m[1], pos: i });
      i += m[1].length;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new FormulaError('Text is missing its closing "', i);
      out.push({ k: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>', '!='].includes(two)) { out.push({ k: 'op', v: two === '!=' ? '<>' : two, pos: i }); i += 2; continue; }
    if ('+-*/^&=<>'.includes(c)) { out.push({ k: 'op', v: c, pos: i }); i++; continue; }
    if (c === '(' || c === ')' || c === ',') { out.push({ k: c, v: c, pos: i }); i++; continue; }
    throw new FormulaError(`Unexpected "${c}"`, i);
  }
  return out;
}

/** Parses formula text. Throws FormulaError with the position of the first problem. */
export function parseFormula(src: string): FormulaNode {
  if (src.length > MAX_FORMULA_LENGTH) throw new FormulaError(`A formula can be at most ${MAX_FORMULA_LENGTH} characters`, MAX_FORMULA_LENGTH);
  const toks = tokenize(src);
  if (!toks.length) throw new FormulaError('The formula is empty', 0);
  let p = 0;
  let depth = 0;
  const peek = () => toks[p];
  const isOp = (...ops: string[]) => peek()?.k === 'op' && ops.includes(peek().v);
  const isWord = (w: string) => peek()?.k === 'id' && peek().v.toUpperCase() === w;
  const end = () => (toks.length ? toks[toks.length - 1].pos + toks[toks.length - 1].v.length : 0);
  const enter = () => { if (++depth > MAX_DEPTH) throw new FormulaError('The formula is nested too deeply', peek()?.pos ?? end()); };

  // Precedence, loosest first: OR, AND, comparison, &, + -, * /, unary -, ^.
  function or(): FormulaNode {
    let a = and();
    while (isWord('OR')) { p++; a = { t: 'bin', op: 'OR', a, b: and() }; }
    return a;
  }
  function and(): FormulaNode {
    let a = cmp();
    while (isWord('AND')) { p++; a = { t: 'bin', op: 'AND', a, b: cmp() }; }
    return a;
  }
  function cmp(): FormulaNode {
    let a = cat();
    while (isOp('=', '<>', '<', '>', '<=', '>=')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: cat() }; }
    return a;
  }
  function cat(): FormulaNode {
    let a = add();
    while (isOp('&')) { p++; a = { t: 'bin', op: '&', a, b: add() }; }
    return a;
  }
  function add(): FormulaNode {
    let a = mul();
    while (isOp('+', '-')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: mul() }; }
    return a;
  }
  function mul(): FormulaNode {
    let a = unary();
    while (isOp('*', '/')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: unary() }; }
    return a;
  }
  function unary(): FormulaNode {
    if (isOp('-')) { p++; enter(); const a = unary(); depth--; return { t: 'neg', a }; }
    if (isOp('+')) { p++; return unary(); }
    return pow();
  }
  function pow(): FormulaNode {
    const a = atom();
    if (isOp('^')) { p++; enter(); const b = unary(); depth--; return { t: 'bin', op: '^', a, b }; }
    return a;
  }
  function atom(): FormulaNode {
    const tok = peek();
    if (!tok) throw new FormulaError('The formula ends too early', end());
    if (tok.k === 'num') { p++; return { t: 'num', v: Number(tok.v) }; }
    if (tok.k === 'str') { p++; return { t: 'str', v: tok.v }; }
    if (tok.k === '(') {
      p++; enter();
      const inner = or();
      depth--;
      if (peek()?.k !== ')') throw new FormulaError('A bracket is not closed', peek()?.pos ?? end());
      p++;
      return inner;
    }
    if (tok.k === 'id') {
      p++;
      const up = tok.v.toUpperCase();
      if (up === 'TRUE' || up === 'FALSE') return { t: 'bool', v: up === 'TRUE' };
      if (peek()?.k === '(') {
        if (!FUNCTIONS[up]) throw new FormulaError(`There is no function called ${tok.v}`, tok.pos);
        p++; enter();
        const args: FormulaNode[] = [];
        if (peek()?.k !== ')') {
          args.push(or());
          while (peek()?.k === ',') { p++; args.push(or()); }
        }
        depth--;
        if (peek()?.k !== ')') throw new FormulaError(`${up}( is not closed`, peek()?.pos ?? end());
        p++;
        const [min, max] = FUNCTIONS[up];
        if (args.length < min || args.length > max) {
          throw new FormulaError(`${up} takes ${min === max ? min : `${min} to ${max}`} value${max === 1 ? '' : 's'}`, tok.pos);
        }
        return { t: 'call', fn: up, args, pos: tok.pos };
      }
      return { t: 'ref', name: tok.v, pos: tok.pos };
    }
    throw new FormulaError(`Unexpected "${tok.v}"`, tok.pos);
  }

  const tree = or();
  if (p < toks.length) throw new FormulaError(`Unexpected "${toks[p].v}"`, toks[p].pos);
  return tree;
}

/** The field names a formula reads, as written. */
export function formulaRefs(node: FormulaNode, out = new Set<string>()): Set<string> {
  if (node.t === 'ref') out.add(node.name);
  else if (node.t === 'neg') formulaRefs(node.a, out);
  else if (node.t === 'bin') { formulaRefs(node.a, out); formulaRefs(node.b, out); }
  else if (node.t === 'call') node.args.forEach((a) => formulaRefs(a, out));
  return out;
}

/** How a name in a formula is matched to a field: case and spaces/underscores do not matter. */
export const formulaName = (s: string) => s.replace(/[\s_]/g, '').toLowerCase();

const blank = (v: FormulaValue) => v === null || v === '';
function num(v: FormulaValue): number | null {
  if (blank(v)) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[\p{Sc}\s,]/gu, ''));
  return Number.isFinite(n) ? n : null;
}
const truthy = (v: FormulaValue) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : !blank(v) && String(v).toLowerCase() !== 'false');
const text = (v: FormulaValue) => (v === null ? '' : typeof v === 'number' ? String(Math.round(v * 1e10) / 1e10) : String(v));
function day(v: FormulaValue): number | null {
  if (blank(v)) return null;
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? null : Math.floor(t / 86_400_000);
}

export interface FormulaContext {
  /** Values by formulaName(field). Missing names are an error (see checkFormula), blank values are null. */
  values: Record<string, FormulaValue>;
  today?: Date;
}

export function evaluateFormula(node: FormulaNode, ctx: FormulaContext): FormulaValue {
  const ev = (n: FormulaNode) => evaluateFormula(n, ctx);
  switch (node.t) {
    case 'num': case 'str': case 'bool': return node.v;
    case 'ref': {
      const key = formulaName(node.name);
      if (!Object.prototype.hasOwnProperty.call(ctx.values, key)) throw new FormulaError(`There is no field called ${node.name}`, node.pos);
      return ctx.values[key];
    }
    case 'neg': { const a = num(ev(node.a)); return a === null ? null : -a; }
    case 'bin': {
      if (node.op === 'AND') return truthy(ev(node.a)) && truthy(ev(node.b));
      if (node.op === 'OR') return truthy(ev(node.a)) || truthy(ev(node.b));
      const a = ev(node.a);
      const b = ev(node.b);
      if (node.op === '&') return text(a) + text(b);
      if (['=', '<>', '<', '>', '<=', '>='].includes(node.op)) {
        const na = num(a);
        const nb = num(b);
        const both = na !== null && nb !== null;
        const c = both ? na! - nb! : text(a).toLowerCase().localeCompare(text(b).toLowerCase());
        if (node.op === '=') return both ? c === 0 : text(a).toLowerCase() === text(b).toLowerCase();
        if (node.op === '<>') return both ? c !== 0 : text(a).toLowerCase() !== text(b).toLowerCase();
        if (blank(a) || blank(b)) return false;
        return node.op === '<' ? c < 0 : node.op === '>' ? c > 0 : node.op === '<=' ? c <= 0 : c >= 0;
      }
      const x = num(a);
      const y = num(b);
      if (x === null || y === null) return null;
      let r: number;
      if (node.op === '+') r = x + y;
      else if (node.op === '-') r = x - y;
      else if (node.op === '*') r = x * y;
      else if (node.op === '/') { if (y === 0) return null; r = x / y; }
      else r = Math.pow(x, y);
      return Number.isFinite(r) ? r : null;
    }
    case 'call': {
      const a = node.args;
      switch (node.fn) {
        case 'IF': return truthy(ev(a[0])) ? ev(a[1]) : a[2] ? ev(a[2]) : null;
        case 'AND': return a.every((x) => truthy(ev(x)));
        case 'OR': return a.some((x) => truthy(ev(x)));
        case 'NOT': return !truthy(ev(a[0]));
        case 'ROUND': {
          const v = num(ev(a[0]));
          const d = a[1] ? num(ev(a[1])) ?? 0 : 0;
          if (v === null) return null;
          const f = Math.pow(10, Math.max(-6, Math.min(10, Math.trunc(d))));
          return Math.round(v * f) / f;
        }
        case 'ABS': { const v = num(ev(a[0])); return v === null ? null : Math.abs(v); }
        case 'MIN': case 'MAX': {
          const vs = a.map((x) => num(ev(x))).filter((v): v is number => v !== null);
          return vs.length ? (node.fn === 'MIN' ? Math.min(...vs) : Math.max(...vs)) : null;
        }
        case 'LEN': return text(ev(a[0])).length;
        case 'UPPER': return text(ev(a[0])).toUpperCase();
        case 'LOWER': return text(ev(a[0])).toLowerCase();
        case 'CONCAT': return a.map((x) => text(ev(x))).join('');
        case 'CONTAINS': return text(ev(a[0])).toLowerCase().includes(text(ev(a[1])).toLowerCase());
        case 'ISBLANK': return blank(ev(a[0]));
        case 'BLANKVALUE': { const v = ev(a[0]); return blank(v) ? ev(a[1]) : v; }
        case 'TODAY': return (ctx.today ?? new Date()).toISOString().slice(0, 10);
        case 'DAYS': { const x = day(ev(a[0])); const y = day(ev(a[1])); return x === null || y === null ? null : x - y; }
        case 'YEAR': case 'MONTH': {
          const v = ev(a[0]);
          if (blank(v) || Number.isNaN(Date.parse(String(v)))) return null;
          const d = new Date(String(v));
          return node.fn === 'YEAR' ? d.getUTCFullYear() : d.getUTCMonth() + 1;
        }
      }
    }
  }
  return null;
}

/**
 * Checks a formula against the names it may use. Returns null when fine, otherwise the first
 * problem with its position, e.g. { message: 'There is no field called Amout', pos: 6 }.
 */
export function checkFormula(src: string, names: string[]): { message: string; pos: number } | null {
  try {
    const tree = parseFormula(src);
    const known = new Set(names.map(formulaName));
    for (const ref of formulaRefs(tree)) {
      if (!known.has(formulaName(ref))) {
        const pos = src.search(new RegExp(`\\b${ref.replace(/\./g, '\\.')}\\b`));
        return { message: `There is no field called ${ref}`, pos: Math.max(0, pos) };
      }
    }
    return null;
  } catch (e) {
    if (e instanceof FormulaError) return { message: e.message, pos: e.pos };
    throw e;
  }
}

/** Parses and evaluates in one step; any problem becomes { error }. */
export function runFormula(src: string, values: Record<string, FormulaValue>, today?: Date): { value: FormulaValue } | { error: string; pos: number } {
  try {
    const keyed: Record<string, FormulaValue> = Object.create(null);
    for (const [k, v] of Object.entries(values)) keyed[formulaName(k)] = v;
    return { value: evaluateFormula(parseFormula(src), { values: keyed, today }) };
  } catch (e) {
    if (e instanceof FormulaError) return { error: e.message, pos: e.pos };
    throw e;
  }
}

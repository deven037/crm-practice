import { bankProfileSync } from './data/store';

/**
 * Money, numbers and times in the signed-in bank's own settings (fix batch 3, finding Y7):
 * the currency, number grouping (lakh or thousands) and time zone come from the bank profile,
 * never from code. A wrong value in the profile falls back to Indian rupees rather than breaking a page.
 */

const FALLBACK = { locale: 'en-IN', currency: 'INR' };

/** The profile, or null before sign-in (and in tests that stand in for the store). */
function profile() {
  try { return bankProfileSync(); } catch { return null; }
}

/** The bank's locale, for number grouping and month names. */
export function bankLocale(): string {
  const l = profile()?.locale;
  if (!l) return FALLBACK.locale;
  try { return Intl.getCanonicalLocales(l)[0] ?? FALLBACK.locale; } catch { return FALLBACK.locale; }
}

export function bankCurrency(): string {
  const c = profile()?.currency;
  return c && /^[A-Z]{3}$/.test(c) ? c : FALLBACK.currency;
}

/** The bank's time zone, for clock times; undefined (the device's own) when none or not valid. */
export function bankTimeZone(): string | undefined {
  const z = profile()?.timezone;
  if (!z) return undefined;
  try { new Intl.DateTimeFormat('en', { timeZone: z }); return z; } catch { return undefined; }
}

const cache = new Map<string, Intl.NumberFormat>();
function nf(opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const locale = bankLocale();
  const key = locale + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) {
    try { f = new Intl.NumberFormat(locale, opts); } catch { f = new Intl.NumberFormat(FALLBACK.locale, { ...opts, ...(opts.currency ? { currency: FALLBACK.currency } : {}) }); }
    cache.set(key, f);
  }
  return f;
}

/** A plain number with the bank's grouping: 12,50,000 or 1,250,000. */
export const num = (n: number, maxDecimals = 2) => nf({ maximumFractionDigits: maxDecimals }).format(Number(n) || 0);

/** An amount in the bank's currency, whole units unless cents are asked for. */
export const bankMoney = (n: number, cents = false) =>
  nf({ style: 'currency', currency: bankCurrency(), minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 }).format(Number(n) || 0);

/** Compact from 10,000 up (₹2.4L, $310K); smaller sums in full. */
export const bankMoneyShort = (n: number) =>
  Math.abs(Number(n) || 0) < 10_000 ? bankMoney(n) : nf({ style: 'currency', currency: bankCurrency(), notation: 'compact', maximumFractionDigits: 1 }).format(Number(n) || 0);

/** The bank currency's symbol, for input hints ("Amount in $"). */
export function currencySymbol(): string {
  const part = nf({ style: 'currency', currency: bankCurrency(), maximumFractionDigits: 0 }).formatToParts(0).find((p) => p.type === 'currency');
  return part?.value ?? bankCurrency();
}

/** Whether amounts are best told in lakh and crore (Indian grouping). */
export const usesLakh = () => bankCurrency() === 'INR' || /-IN$/i.test(bankLocale());

/** A calendar date in the bank's language ("9 Dec 2026"). Plain dates (2026-12-09) never shift a day. */
export function bankDate(value: string | number | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const plainDay = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  try { return d.toLocaleDateString(bankLocale(), plainDay ? { ...opts, timeZone: 'UTC' } : opts); } catch { return d.toDateString(); }
}

/** A clock time, or date and time, in the bank's time zone ("9 Dec, 14:30"). */
export function bankTime(value: string | number | Date, opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  try { return d.toLocaleString(bankLocale(), { ...opts, timeZone: bankTimeZone() }); } catch { return d.toLocaleString(); }
}

/** Strips any currency sign, spaces and grouping from a typed amount: "₹ 50,00,000" -> "5000000". */
export const stripMoney = (text: string) => text.replace(/[\p{Sc}\s,]/gu, '').replace(/^(Rs\.?|INR|USD)/i, '');

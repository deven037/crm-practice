/**
 * The record type chosen on New (fix batch 3, finding P9). The New panel puts it in the address as
 * ?rt=<id>; whatever form then makes the record sends it once, with the create. The server checks it
 * and keeps it for the record's life.
 */
export function newRecordType(): string | undefined {
  try {
    if (!/\/new\/?$/.test(window.location.pathname)) return undefined;
    return new URLSearchParams(window.location.search).get('rt') || undefined;
  } catch { return undefined; }
}

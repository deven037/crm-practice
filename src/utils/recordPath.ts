import { moduleOf } from '../modules';

/** Where a module's records open: /deals, or /m/lockers for one the bank made. */
export const modulePath = (module: string): string => moduleOf(module)?.path ?? `/${module}`;
export const recordPath = (module: string, id: string): string => `${modulePath(module)}/${id}`;

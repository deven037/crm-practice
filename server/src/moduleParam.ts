import { z } from 'zod';
import { type Area, type ModuleIn, isIn } from './modules.js';

/** A module named in a request: one the place lists for this bank right now, its own modules included. */
export const inModules = <A extends Area>(area: A, message = 'That module does not exist.') =>
  z.string({ required_error: message, invalid_type_error: message }).max(80).refine((m): m is ModuleIn<A> => isIn(area, m), message);

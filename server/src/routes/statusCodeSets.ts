import { Router } from 'express';
import { store } from '../db.js';
import { StatusCodeSet } from '../types.js';
import { setupReadOnlyRouter } from './setupReadOnly.js';

// Read only: changed in Setup (draft, then publish).
export const statusCodeSetsRouter: Router = setupReadOnlyRouter<StatusCodeSet>(store.statusCodeSets, 'Status code set', 'Picklists & stages');

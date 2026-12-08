import { Router } from 'express';
import { store } from '../db.js';
import { DedupeRule } from '../types.js';
import { setupReadOnlyRouter } from './setupReadOnly.js';

// Read only: changed in Setup (draft, then publish).
export const dedupeRulesRouter: Router = setupReadOnlyRouter<DedupeRule>(store.dedupeRules, 'Duplicate rule', 'Rules');

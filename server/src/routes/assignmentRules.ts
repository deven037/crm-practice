import { Router } from 'express';
import { store } from '../db.js';
import { AssignmentRule } from '../types.js';
import { setupReadOnlyRouter } from './setupReadOnly.js';

// Read only: changed in Setup (draft, then publish).
export const assignmentRulesRouter: Router = setupReadOnlyRouter<AssignmentRule>(store.assignmentRules, 'Assignment rule', 'Rules');

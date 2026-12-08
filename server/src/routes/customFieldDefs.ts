import { Router } from 'express';
import { store } from '../db.js';
import { CustomFieldDef } from '../types.js';
import { setupReadOnlyRouter } from './setupReadOnly.js';

// Read only: changed in Setup (draft, then publish).
export const customFieldDefsRouter: Router = setupReadOnlyRouter<CustomFieldDef>(store.customFieldDefs, 'Custom field', 'Modules & fields');

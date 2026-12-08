import { Router } from 'express';
import { store } from '../db.js';
import { RoleDef } from '../types.js';
import { setupReadOnlyRouter } from './setupReadOnly.js';

// Read only: changed in Setup (draft, then publish).
export const roleDefsRouter: Router = setupReadOnlyRouter<RoleDef>(store.roleDefs, 'Role', 'Users & roles');

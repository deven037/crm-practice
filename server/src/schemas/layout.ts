import { z } from 'zod';
import { inModules } from '../moduleParam.js';

export const layoutSchema = z.object({
  id: z.string().optional(),
  module: inModules('fields'),
  target: z.enum(['form', 'detail']),
  fieldIds: z.array(z.string()).default([]),
});

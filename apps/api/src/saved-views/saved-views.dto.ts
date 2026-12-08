import { z } from 'zod';
import { ASSET_STATUSES } from '@assetnest/domain';
import { CONDITION } from '../assets/dto.js';

export const savedViewQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    status: z.enum(ASSET_STATUSES).optional(),
    condition: z.enum(CONDITION).optional(),
    categoryId: z.uuid().optional(),
    locationId: z.uuid().optional(),
    sort: z.enum(['createdAt', 'displayName', 'assetTag', 'status', 'updatedAt']).optional(),
    order: z.enum(['asc', 'desc']).optional(),
  })
  .strict();
export type SavedViewQuery = z.infer<typeof savedViewQuerySchema>;

export const createSavedViewSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  query: savedViewQuerySchema.default({}),
});
export type CreateSavedViewInput = z.infer<typeof createSavedViewSchema>;

export const updateSavedViewSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    query: savedViewQuerySchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field must be provided');
export type UpdateSavedViewInput = z.infer<typeof updateSavedViewSchema>;

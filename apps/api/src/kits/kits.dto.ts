import { z } from 'zod';

export const createKitSchema = z.object({
  name: z.string().trim().min(1, 'Kit name is required').max(200),
  description: z.string().trim().max(2000).optional(),
  containerAssetId: z.uuid().nullable().optional(),
});
export type CreateKitInput = z.infer<typeof createKitSchema>;

export const updateKitSchema = createKitSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field must be provided');
export type UpdateKitInput = z.infer<typeof updateKitSchema>;

export const addKitItemSchema = z.object({
  assetId: z.uuid(),
  quantity: z.number().int().min(1).max(10000).default(1),
  notes: z.string().trim().max(1000).optional(),
});
export type AddKitItemInput = z.infer<typeof addKitItemSchema>;

export const updateKitItemSchema = z
  .object({
    quantity: z.number().int().min(1).max(10000),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field must be provided');
export type UpdateKitItemInput = z.infer<typeof updateKitItemSchema>;

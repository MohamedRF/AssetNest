import { z } from 'zod';
import { EXPORT_FORMATS, REPORTS } from './dto.js';

export const EXPORT_CADENCES = ['daily', 'weekly', 'monthly'] as const;

export const createScheduledExportSchema = z.object({
  report: z.enum(REPORTS),
  format: z.enum(EXPORT_FORMATS).default('csv'),
  cadence: z.enum(EXPORT_CADENCES),
  enabled: z.boolean().default(true),
});
export type CreateScheduledExportInput = z.infer<typeof createScheduledExportSchema>;

export const updateScheduledExportSchema = z
  .object({
    report: z.enum(REPORTS).optional(),
    format: z.enum(EXPORT_FORMATS).optional(),
    cadence: z.enum(EXPORT_CADENCES).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'At least one field must be provided');
export type UpdateScheduledExportInput = z.infer<typeof updateScheduledExportSchema>;

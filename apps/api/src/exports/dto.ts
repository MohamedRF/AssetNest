import { z } from 'zod';

export const REPORTS = ['assets', 'warranties', 'maintenance'] as const;
export type ReportKind = (typeof REPORTS)[number];

export const EXPORT_FORMATS = ['csv', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const createExportSchema = z.object({
  report: z.enum(REPORTS),
  format: z.enum(EXPORT_FORMATS).default('csv'),
});
export type CreateExportInput = z.infer<typeof createExportSchema>;

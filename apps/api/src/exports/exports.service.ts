import { PassThrough, type Writable } from 'node:stream';
import { HttpStatus, Inject, Injectable, HttpException } from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import PDFDocument from 'pdfkit';
import { exports as exportsTable } from '@assetnest/db';
import type { Database } from '@assetnest/db';
import { exportExpiryCutoff, isExportExpired } from '@assetnest/domain';
import { DATABASE, OBJECT_STORAGE } from '../common/tokens.js';
import { writeAuditLog } from '../common/audit.js';
import { httpCode } from '../common/problem.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import { PoliciesService } from '../policies/policies.service.js';
import type { ObjectStorage } from '../documents/storage.js';
import type { ExportFormat, ReportKind } from './dto.js';

const CHUNK_SIZE = 500;

export interface ExportListRow {
  id: string;
  report: string;
  status: string;
  requestedBy: string | null;
  createdAt: Date;
}

/**
 * Spreadsheet formula-injection defense (OWASP CSV Injection). Excel, Sheets and
 * LibreOffice treat a leading = + - @ (or a leading tab/CR) as the start of a
 * formula even inside a quoted cell, so untrusted text is prefixed with a single
 * quote to force literal display. Genuinely numeric cells (amounts, costs) are
 * validated numeric upstream and must be preserved verbatim, so they bypass this
 * via the `numeric` option.
 */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

function neutralizeFormula(value: string): string {
  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

function csvEscape(value: string | null | undefined, options: { numeric?: boolean } = {}): string {
  const raw = value ?? '';
  const safe = options.numeric ? raw : neutralizeFormula(raw);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

interface ReportCell {
  value: string | null;
  numeric?: boolean;
}

interface ReportChunk {
  header: readonly string[] | null;
  rows: ReadonlyArray<readonly ReportCell[]>;
}

const REPORT_TITLES: Record<ReportKind, string> = {
  assets: 'Asset register',
  warranties: 'Warranty coverage',
  maintenance: 'Maintenance records',
};

@Injectable()
export class ExportsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly policies: PoliciesService,
  ) {}

  private objectKeyFor(workspaceId: string, exportId: string, format: ExportFormat): string {
    return `exports/${workspaceId}/${exportId}.${format}`;
  }

  async listAll(ctx: WorkspaceContext) {
    const policy = await this.policies.getExportPolicy(ctx);
    // Disabled policy hides all exports (and their metadata) from every caller.
    if (!policy.enabled) {
      return { exports: [] as ExportListRow[], policy };
    }
    const cutoff = exportExpiryCutoff(policy);
    const rows = await this.db
      .select({
        id: exportsTable.id,
        report: exportsTable.report,
        status: exportsTable.status,
        requestedBy: exportsTable.requestedBy,
        createdAt: exportsTable.createdAt,
      })
      .from(exportsTable)
      .where(
        and(
          eq(exportsTable.workspaceId, ctx.workspaceId),
          cutoff ? gte(exportsTable.createdAt, cutoff) : undefined,
        ),
      )
      .orderBy(desc(exportsTable.createdAt), desc(exportsTable.id))
      .limit(20);
    return { exports: rows, policy };
  }

  async generate(ctx: WorkspaceContext, actorId: string, report: ReportKind, format: ExportFormat = 'csv') {
    const policy = await this.policies.getExportPolicy(ctx);
    if (!policy.enabled) {
      throw httpCode(
        HttpStatus.FORBIDDEN,
        'Exports are disabled by this workspace’s export policy',
        'EXPORT_DISABLED',
      );
    }
    const [exportRow] = await this.db
      .insert(exportsTable)
      .values({
        workspaceId: ctx.workspaceId,
        requestedBy: actorId,
        report,
        objectKey: 'pending',
        status: 'pending',
      })
      .returning({ id: exportsTable.id });
    if (!exportRow) {
      throw httpCode(HttpStatus.INTERNAL_SERVER_ERROR, 'Could not create export', 'EXPORT_FAILED');
    }
    const objectKey = this.objectKeyFor(ctx.workspaceId, exportRow.id, format);
    const pass = new PassThrough();
    // The real error propagates via the writer/upload promises; without a
    // permanent listener, destroying the stream on failure would emit an
    // unhandled 'error' event and crash the process.
    pass.on('error', () => undefined);
    // Start the upload immediately so generation streams into storage without
    // buffering the whole report in memory (chunked queries + pipe).
    const putPromise = this.storage.putStream(
      objectKey,
      pass,
      format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8',
    );
    // Avoid an unhandled rejection if generation aborts before we await below.
    putPromise.catch(() => undefined);
    try {
      if (format === 'pdf') {
        // doc.pipe(pass) ends the destination when the document finishes.
        await this.writePdfReport(pass, ctx, report);
      } else {
        await this.writeCsvReport(pass, ctx, report);
        pass.end();
      }
      await putPromise;
      // The object is fully written. Only now publish completion metadata, so
      // the download endpoint never advertises a half-written file.
      await this.db
        .update(exportsTable)
        .set({ objectKey, status: 'completed' })
        .where(eq(exportsTable.id, exportRow.id));
      await writeAuditLog(this.db, {
        workspaceId: ctx.workspaceId,
        actorId,
        action: 'export.completed',
        resource: 'export',
        resourceId: exportRow.id,
        metadata: { report, format },
      });
      return {
        id: exportRow.id,
        report,
        format,
        status: 'completed',
        downloadUrl: `/api/v1/workspaces/${ctx.workspaceId}/exports/${exportRow.id}/download`,
      };
    } catch (error) {
      pass.destroy(error instanceof Error ? error : undefined);
      await putPromise.catch(() => undefined);
      await this.storage.remove(objectKey).catch(() => undefined);
      await this.db.update(exportsTable).set({ status: 'failed' }).where(eq(exportsTable.id, exportRow.id));
      if (error instanceof HttpException) {
        throw error;
      }
      throw httpCode(HttpStatus.INTERNAL_SERVER_ERROR, 'Could not generate the export', 'EXPORT_FAILED');
    }
  }

  /** Backpressure-aware line writer shared by the CSV paths. */
  private writer(out: Writable) {
    return (line: string) =>
      new Promise<void>((resolvePromise, rejectPromise) => {
        const onError = (error: Error) => {
          out.removeListener('drain', onDrain);
          rejectPromise(error);
        };
        const onDrain = () => {
          out.removeListener('error', onError);
          resolvePromise();
        };
        out.once('error', onError);
        if (out.write(line + '\n')) {
          out.removeListener('error', onError);
          resolvePromise();
        } else {
          out.once('drain', onDrain);
        }
      });
  }

  private async writeCsvReport(out: Writable, ctx: WorkspaceContext, report: ReportKind): Promise<void> {
    const write = this.writer(out);
    for await (const chunk of this.reportChunks(ctx, report)) {
      if (chunk.header) {
        await write(chunk.header.join(','));
      }
      for (const row of chunk.rows) {
        await write(row.map((cell) => csvEscape(cell.value, { numeric: cell.numeric === true })).join(','));
      }
    }
  }

  private async writePdfReport(out: Writable, ctx: WorkspaceContext, report: ReportKind): Promise<void> {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    doc.pipe(out);
    doc.font('Helvetica-Bold').fontSize(16).text(`AssetNest — ${REPORT_TITLES[report]}`);
    doc.moveDown(0.5).font('Helvetica').fontSize(9);
    for await (const chunk of this.reportChunks(ctx, report)) {
      if (chunk.header) {
        doc.font('Helvetica-Bold').fontSize(9).text(chunk.header.join(' | '), { lineGap: 3 });
        doc.font('Helvetica');
      }
      for (const row of chunk.rows) {
        doc.fontSize(8).text(row.map((cell) => cell.value ?? '').join(' | '), { lineGap: 2 });
      }
    }
    doc.end();
    // Completion is signalled by the storage upload draining `out` (the caller
    // awaits putPromise); pipe() ends `out` when the document finishes.
  }

  /**
   * Chunked report rows (500 at a time — O(chunk) memory). The first chunk
   * carries the header. Shared by the CSV and PDF writers so both formats
   * always describe the same report.
   */
  private async *reportChunks(ctx: WorkspaceContext, report: ReportKind): AsyncGenerator<ReportChunk> {
    if (report === 'assets') {
      const header = [
        'asset_tag',
        'display_name',
        'serial_number',
        'status',
        'condition',
        'purchase_date',
        'amount',
        'currency',
        'location_path',
        'category_name',
        'tags',
        'created_at',
      ];
      let offset = 0;
      let first = true;
      for (;;) {
        const rows = await this.db.execute<{
          asset_tag: string;
          display_name: string;
          serial_number: string | null;
          status: string;
          condition: string;
          purchase_date: string | null;
          amount: string | null;
          currency: string | null;
          location_path: string | null;
          category_name: string | null;
          tags: string | null;
          created_at: Date;
        }>(
          sql`select a.asset_tag, a.display_name, a.serial_number, a.status, a.condition,
                     a.purchased_at::text as purchase_date, a.amount::text as amount, a.currency,
                     l.path as location_path, c.name as category_name,
                     coalesce((select string_agg(t.tag, ';' order by t.tag) from asset_tags t where t.asset_id = a.id), '') as tags,
                     a.created_at
              from assets a
              left join locations l on l.id = a.location_id
              left join categories c on c.id = a.category_id
              where a.workspace_id = ${ctx.workspaceId} and a.deleted_at is null
              order by a.asset_tag
              limit ${CHUNK_SIZE} offset ${offset}`,
        );
        if (rows.rows.length === 0) {
          if (first) yield { header, rows: [] };
          break;
        }
        yield {
          header: first ? header : null,
          rows: rows.rows.map((row) => [
            { value: row.asset_tag },
            { value: row.display_name },
            { value: row.serial_number },
            { value: row.status },
            { value: row.condition },
            { value: row.purchase_date },
            { value: row.amount, numeric: true },
            { value: row.currency },
            { value: row.location_path },
            { value: row.category_name },
            { value: row.tags },
            { value: String(row.created_at) },
          ]),
        };
        first = false;
        offset += CHUNK_SIZE;
        if (rows.rows.length < CHUNK_SIZE) break;
      }
      return;
    }

    if (report === 'warranties') {
      const header = ['asset_tag', 'asset_name', 'provider', 'starts_on', 'expires_on', 'status', 'details'];
      let offset = 0;
      let first = true;
      for (;;) {
        const rows = await this.db.execute<{
          asset_tag: string;
          asset_name: string;
          provider: string;
          starts_on: string;
          expires_on: string;
          details: string | null;
        }>(
          sql`select a.asset_tag, a.display_name as asset_name, w.provider, w.starts_on::text as starts_on,
                     w.expires_on::text as expires_on, w.details
              from warranties w
              join assets a on a.id = w.asset_id
              where w.workspace_id = ${ctx.workspaceId}
              order by w.expires_on
              limit ${CHUNK_SIZE} offset ${offset}`,
        );
        if (rows.rows.length === 0) {
          if (first) yield { header, rows: [] };
          break;
        }
        const today = new Date().toISOString().slice(0, 10);
        yield {
          header: first ? header : null,
          rows: rows.rows.map((row) => [
            { value: row.asset_tag },
            { value: row.asset_name },
            { value: row.provider },
            { value: row.starts_on },
            { value: row.expires_on },
            { value: row.expires_on < today ? 'expired' : 'active' },
            { value: row.details },
          ]),
        };
        first = false;
        offset += CHUNK_SIZE;
        if (rows.rows.length < CHUNK_SIZE) break;
      }
      return;
    }

    // maintenance
    const header = ['asset_tag', 'asset_name', 'performed_at', 'vendor', 'cost', 'currency', 'notes'];
    let offset = 0;
    let first = true;
    for (;;) {
      const rows = await this.db.execute<{
        asset_tag: string;
        asset_name: string;
        performed_at: string;
        vendor: string | null;
        cost: string | null;
        currency: string | null;
        notes: string | null;
      }>(
        sql`select a.asset_tag, a.display_name as asset_name, r.performed_at::text as performed_at,
                   v.name as vendor, r.cost::text as cost, r.currency, r.notes
            from maintenance_records r
            join assets a on a.id = r.asset_id
            left join vendors v on v.id = r.vendor_id
            where r.workspace_id = ${ctx.workspaceId}
            order by r.performed_at desc
            limit ${CHUNK_SIZE} offset ${offset}`,
      );
      if (rows.rows.length === 0) {
        if (first) yield { header, rows: [] };
        break;
      }
      yield {
        header: first ? header : null,
        rows: rows.rows.map((row) => [
          { value: row.asset_tag },
          { value: row.asset_name },
          { value: row.performed_at },
          { value: row.vendor },
          { value: row.cost, numeric: true },
          { value: row.currency },
          { value: row.notes },
        ]),
      };
      first = false;
      offset += CHUNK_SIZE;
      if (rows.rows.length < CHUNK_SIZE) break;
    }
  }

  async getForDownload(ctx: WorkspaceContext, exportId: string) {
    // Policy is re-evaluated at download time so a later change (disable, or a
    // shorter maxAgeDays) applies to files that were generated earlier.
    const policy = await this.policies.getExportPolicy(ctx);
    if (!policy.enabled) {
      throw httpCode(
        HttpStatus.FORBIDDEN,
        'Exports are disabled by this workspace’s export policy',
        'EXPORT_DISABLED',
      );
    }
    const [row] = await this.db
      .select()
      .from(exportsTable)
      .where(and(eq(exportsTable.id, exportId), eq(exportsTable.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!row) {
      throw httpCode(HttpStatus.NOT_FOUND, 'Export not found', 'EXPORT_NOT_FOUND');
    }
    if (row.status !== 'completed') {
      throw httpCode(HttpStatus.CONFLICT, 'Export is not ready', 'EXPORT_NOT_READY');
    }
    if (isExportExpired(row.createdAt, policy)) {
      throw httpCode(HttpStatus.GONE, 'Export file is missing (may have expired)', 'EXPORT_EXPIRED');
    }
    const info = await this.storage.stat(row.objectKey).catch(() => null);
    if (!info) {
      throw httpCode(HttpStatus.GONE, 'Export file is missing (may have expired)', 'EXPORT_EXPIRED');
    }
    const format: ExportFormat = row.objectKey.endsWith('.pdf') ? 'pdf' : 'csv';
    let stream: Awaited<ReturnType<ObjectStorage['getStream']>>;
    try {
      stream = await this.storage.getStream(row.objectKey);
    } catch {
      throw httpCode(HttpStatus.GONE, 'Export file is missing (may have expired)', 'EXPORT_EXPIRED');
    }
    return { row, stream, size: info.size, format };
  }
}

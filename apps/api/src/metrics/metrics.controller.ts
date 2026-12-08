import { Controller, Get, HttpCode, Inject, NotFoundException, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import type { AppConfig } from '@assetnest/config';
import type { Database } from '@assetnest/db';
import type { Response } from 'express';
import { APP_CONFIG, DATABASE } from '../common/tokens.js';
import { Public } from '../common/public.decorator.js';
import { ApiProblemResponse, openApiSchema } from '../common/openapi.js';
import { z } from 'zod';
import { MetricsService } from './metrics.service.js';

/**
 * Prometheus scrape endpoint (`GET /api/metrics`). Disabled unless
 * METRICS_ENABLED=true — when enabled it is unauthenticated by design (the
 * standard Prometheus model), so restrict it at the reverse proxy /
 * network layer in production.
 */
@Public()
@ApiTags('System')
@ApiProblemResponse()
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Get()
  @ApiOperation({ operationId: 'getMetrics' })
  @ApiOkResponse({
    schema: openApiSchema(z.looseObject({})),
    headers: { 'Content-Type': { schema: { type: 'string' } } },
  })
  @HttpCode(200)
  async scrape(@Res({ passthrough: true }) res: Response): Promise<string> {
    if (!this.config.METRICS_ENABLED) {
      throw new NotFoundException({ message: 'Not found', code: 'METRICS_DISABLED' });
    }
    await this.refreshDatabaseGauges();
    const { contentType, body } = await this.metrics.render();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    return body;
  }

  private async refreshDatabaseGauges(): Promise<void> {
    try {
      const rows = await this.db.execute<{ unpublished: number; oldest_age_seconds: number | null }>(
        sql`select count(*)::int as unpublished,
                   coalesce(extract(epoch from (now() - min(occurred_at)))::float8, 0) as oldest_age_seconds
              from outbox_events where published_at is null`,
      );
      const row = rows.rows[0];
      this.metrics.outboxUnpublished.set(row?.unpublished ?? 0);
      this.metrics.outboxOldestAgeSeconds.set(row?.oldest_age_seconds ?? 0);
    } catch {
      // A failed gauge refresh must never fail the scrape.
    }
  }
}

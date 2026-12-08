import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentAuth } from '../auth/current-user.decorator.js';
import { CurrentWorkspace } from '../auth/current-workspace.decorator.js';
import { RequirePermissions } from '../auth/permissions.decorator.js';
import type { AuthContext } from '../auth/session-auth.guard.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import { ApiProblemResponse, openApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { AlertsService } from './alerts.service.js';

const alertShape = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  recipientId: z.uuid(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  resourceType: z.string().nullable(),
  resourceId: z.uuid().nullable(),
  dedupeKey: z.string(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const listAlertsResponse = openApiSchema(
  z.object({ alerts: z.array(alertShape), unreadCount: z.number().int() }),
);
const markAllReadResponse = openApiSchema(z.object({ ok: z.literal(true), updated: z.number().int() }));

/** Own inbox only: alerts are addressed per member and never cross users. */
@ApiTags('Alerts')
@ApiSecurity('bearer')
@ApiSecurity('cookieAuth')
@ApiProblemResponse()
@Controller({ path: 'workspaces/:workspaceId/alerts', version: '1' })
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  @ApiOperation({ operationId: 'listAlerts', description: 'Own alerts, newest first. Requires assets:read.' })
  @ApiOkResponse({ schema: listAlertsResponse })
  @RequirePermissions('assets:read')
  async list(@CurrentWorkspace() ctx: WorkspaceContext, @CurrentAuth() auth: AuthContext) {
    return this.alerts.listMine(ctx, auth.user.id);
  }

  @Post('read-all')
  @ApiOperation({ operationId: 'markAllAlertsRead', description: 'Mark every own unread alert read.' })
  @ApiBody({ schema: openApiSchema(z.object({}).strict(), 'input') })
  @ApiOkResponse({ schema: markAllReadResponse })
  @RequirePermissions('assets:read')
  @HttpCode(HttpStatus.OK)
  async markAllRead(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(z.object({}).strict())) _body: Record<string, unknown>,
  ) {
    void _body;
    return this.alerts.markAllRead(ctx, auth.user.id);
  }

  @Post(':alertId/read')
  @ApiOperation({ operationId: 'markAlertRead', description: 'Mark one own alert read.' })
  @ApiOkResponse({ schema: openApiSchema(alertShape) })
  @RequirePermissions('assets:read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentAuth() auth: AuthContext,
    @Param('alertId') alertId: string,
  ) {
    return this.alerts.markRead(ctx, auth.user.id, alertId);
  }
}

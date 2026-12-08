import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentWorkspace } from '../auth/current-workspace.decorator.js';
import { RequirePermissions } from '../auth/permissions.decorator.js';
import type { PublicUser } from '../auth/auth.service.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import { ApiProblemResponse, openApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import {
  createScheduledExportSchema,
  updateScheduledExportSchema,
  type CreateScheduledExportInput,
  type UpdateScheduledExportInput,
} from './scheduled-exports.dto.js';
import { ScheduledExportsService } from './scheduled-exports.service.js';

const scheduledExportShape = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  requestedBy: z.uuid().nullable(),
  report: z.enum(['assets', 'warranties', 'maintenance']),
  format: z.enum(['csv', 'pdf']),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  enabled: z.boolean(),
  nextRunAt: z.iso.datetime(),
  lastRunAt: z.iso.datetime().nullable(),
  lastExportId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const listScheduledExportsResponse = openApiSchema(
  z.object({ scheduledExports: z.array(scheduledExportShape) }),
);
const scheduledExportResponse = openApiSchema(scheduledExportShape);
const okResponse = openApiSchema(z.object({ ok: z.literal(true) }));

/** Recurring exports. Reads need reports:read; managing schedules needs exports:manage. */
@ApiTags('Exports')
@ApiSecurity('bearer')
@ApiSecurity('cookieAuth')
@ApiProblemResponse()
@Controller({ path: 'workspaces/:workspaceId/scheduled-exports', version: '1' })
export class ScheduledExportsController {
  constructor(private readonly schedules: ScheduledExportsService) {}

  @Get()
  @ApiOperation({ operationId: 'listScheduledExports', description: 'Requires reports:read.' })
  @ApiOkResponse({ schema: listScheduledExportsResponse })
  @RequirePermissions('reports:read')
  async list(@CurrentWorkspace() ctx: WorkspaceContext) {
    return this.schedules.list(ctx);
  }

  @Post()
  @ApiOperation({ operationId: 'createScheduledExport', description: 'Requires exports:manage.' })
  @ApiBody({ schema: openApiSchema(createScheduledExportSchema, 'input') })
  @ApiCreatedResponse({ schema: scheduledExportResponse })
  @RequirePermissions('exports:manage')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createScheduledExportSchema)) body: CreateScheduledExportInput,
  ) {
    return this.schedules.create(ctx, user.id, body);
  }

  @Patch(':scheduleId')
  @ApiOperation({ operationId: 'updateScheduledExport', description: 'Requires exports:manage.' })
  @ApiBody({ schema: openApiSchema(updateScheduledExportSchema, 'input') })
  @ApiOkResponse({ schema: scheduledExportResponse })
  @RequirePermissions('exports:manage')
  async update(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('scheduleId') scheduleId: string,
    @Body(new ZodValidationPipe(updateScheduledExportSchema)) body: UpdateScheduledExportInput,
  ) {
    return this.schedules.update(ctx, user.id, scheduleId, body);
  }

  @Delete(':scheduleId')
  @ApiOperation({ operationId: 'deleteScheduledExport', description: 'Requires exports:manage.' })
  @ApiOkResponse({ schema: okResponse })
  @RequirePermissions('exports:manage')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('scheduleId') scheduleId: string,
  ) {
    return this.schedules.remove(ctx, user.id, scheduleId);
  }
}

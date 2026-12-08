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
import { ASSET_STATUSES } from '@assetnest/domain';
import { CONDITION } from '../assets/dto.js';
import {
  createSavedViewSchema,
  updateSavedViewSchema,
  type CreateSavedViewInput,
  type UpdateSavedViewInput,
} from './saved-views.dto.js';
import { SavedViewsService } from './saved-views.service.js';

const savedViewShape = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  ownerId: z.uuid(),
  name: z.string(),
  queryJson: z.looseObject({
    q: z.string().optional(),
    status: z.enum(ASSET_STATUSES).optional(),
    condition: z.enum(CONDITION).optional(),
    categoryId: z.uuid().optional(),
    locationId: z.uuid().optional(),
    sort: z.enum(['createdAt', 'displayName', 'assetTag', 'status', 'updatedAt']).optional(),
    order: z.enum(['asc', 'desc']).optional(),
  }),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const listSavedViewsResponse = openApiSchema(z.object({ savedViews: z.array(savedViewShape) }));
const savedViewResponse = openApiSchema(savedViewShape);
const okResponse = openApiSchema(z.object({ ok: z.literal(true) }));

@ApiTags('Saved views')
@ApiSecurity('bearer')
@ApiSecurity('cookieAuth')
@ApiProblemResponse()
@Controller({ path: 'workspaces/:workspaceId/saved-views', version: '1' })
export class SavedViewsController {
  constructor(private readonly savedViews: SavedViewsService) {}

  @Get()
  @ApiOperation({ operationId: 'listSavedViews', description: 'Own saved views. Requires assets:read.' })
  @ApiOkResponse({ schema: listSavedViewsResponse })
  @RequirePermissions('assets:read')
  async list(@CurrentWorkspace() ctx: WorkspaceContext, @CurrentUser() user: PublicUser) {
    return this.savedViews.listMine(ctx, user.id);
  }

  @Post()
  @ApiOperation({ operationId: 'createSavedView', description: 'Requires assets:read.' })
  @ApiBody({ schema: openApiSchema(createSavedViewSchema, 'input') })
  @ApiCreatedResponse({ schema: savedViewResponse })
  @RequirePermissions('assets:read')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createSavedViewSchema)) body: CreateSavedViewInput,
  ) {
    return this.savedViews.create(ctx, user.id, body);
  }

  @Patch(':viewId')
  @ApiOperation({ operationId: 'updateSavedView', description: 'Requires assets:read.' })
  @ApiBody({ schema: openApiSchema(updateSavedViewSchema, 'input') })
  @ApiOkResponse({ schema: savedViewResponse })
  @RequirePermissions('assets:read')
  async update(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('viewId') viewId: string,
    @Body(new ZodValidationPipe(updateSavedViewSchema)) body: UpdateSavedViewInput,
  ) {
    return this.savedViews.update(ctx, user.id, viewId, body);
  }

  @Delete(':viewId')
  @ApiOperation({ operationId: 'deleteSavedView', description: 'Requires assets:read.' })
  @ApiOkResponse({ schema: okResponse })
  @RequirePermissions('assets:read')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('viewId') viewId: string,
  ) {
    return this.savedViews.remove(ctx, user.id, viewId);
  }
}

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
  addKitItemSchema,
  createKitSchema,
  updateKitItemSchema,
  updateKitSchema,
  type AddKitItemInput,
  type CreateKitInput,
  type UpdateKitInput,
  type UpdateKitItemInput,
} from './kits.dto.js';
import { KitsService } from './kits.service.js';

const kitShape = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  containerAssetId: z.uuid().nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const kitListShape = kitShape.extend({ itemCount: z.number().int() });

const kitItemShape = z.object({
  id: z.uuid(),
  assetId: z.uuid(),
  assetTag: z.string(),
  displayName: z.string(),
  status: z.string(),
  quantity: z.number().int(),
  notes: z.string().nullable(),
});

const kitDetailShape = kitShape.extend({ items: z.array(kitItemShape) });

const kitItemRowShape = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  kitId: z.uuid(),
  assetId: z.uuid(),
  quantity: z.number().int(),
  notes: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const listKitsResponse = openApiSchema(z.object({ kits: z.array(kitListShape) }));
const kitResponse = openApiSchema(kitShape);
const kitDetailResponse = openApiSchema(kitDetailShape);
const kitItemResponse = openApiSchema(kitItemRowShape);
const okResponse = openApiSchema(z.object({ ok: z.literal(true) }));

/** Asset collections/kits: named groupings with quantities. */
@ApiTags('Kits')
@ApiSecurity('bearer')
@ApiSecurity('cookieAuth')
@ApiProblemResponse()
@Controller({ path: 'workspaces/:workspaceId/kits', version: '1' })
export class KitsController {
  constructor(private readonly kits: KitsService) {}

  @Get()
  @ApiOperation({ operationId: 'listKits', description: 'Requires assets:read.' })
  @ApiOkResponse({ schema: listKitsResponse })
  @RequirePermissions('assets:read')
  async list(@CurrentWorkspace() ctx: WorkspaceContext) {
    return this.kits.list(ctx);
  }

  @Post()
  @ApiOperation({ operationId: 'createKit', description: 'Requires assets:write.' })
  @ApiBody({ schema: openApiSchema(createKitSchema, 'input') })
  @ApiCreatedResponse({ schema: kitResponse })
  @RequirePermissions('assets:write')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createKitSchema)) body: CreateKitInput,
  ) {
    return this.kits.create(ctx, user.id, body);
  }

  @Get(':kitId')
  @ApiOperation({ operationId: 'getKit', description: 'Requires assets:read.' })
  @ApiOkResponse({ schema: kitDetailResponse })
  @RequirePermissions('assets:read')
  async get(@CurrentWorkspace() ctx: WorkspaceContext, @Param('kitId') kitId: string) {
    return this.kits.get(ctx, kitId);
  }

  @Patch(':kitId')
  @ApiOperation({ operationId: 'updateKit', description: 'Requires assets:write.' })
  @ApiBody({ schema: openApiSchema(updateKitSchema, 'input') })
  @ApiOkResponse({ schema: kitResponse })
  @RequirePermissions('assets:write')
  async update(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('kitId') kitId: string,
    @Body(new ZodValidationPipe(updateKitSchema)) body: UpdateKitInput,
  ) {
    return this.kits.update(ctx, user.id, kitId, body);
  }

  @Delete(':kitId')
  @ApiOperation({ operationId: 'deleteKit', description: 'Requires assets:write.' })
  @ApiOkResponse({ schema: okResponse })
  @RequirePermissions('assets:write')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('kitId') kitId: string,
  ) {
    return this.kits.remove(ctx, user.id, kitId);
  }

  @Post(':kitId/items')
  @ApiOperation({ operationId: 'addKitItem', description: 'Requires assets:write.' })
  @ApiBody({ schema: openApiSchema(addKitItemSchema, 'input') })
  @ApiCreatedResponse({ schema: kitItemResponse })
  @RequirePermissions('assets:write')
  @HttpCode(HttpStatus.CREATED)
  async addItem(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('kitId') kitId: string,
    @Body(new ZodValidationPipe(addKitItemSchema)) body: AddKitItemInput,
  ) {
    return this.kits.addItem(ctx, user.id, kitId, body);
  }

  @Patch(':kitId/items/:itemId')
  @ApiOperation({ operationId: 'updateKitItem', description: 'Requires assets:write.' })
  @ApiBody({ schema: openApiSchema(updateKitItemSchema, 'input') })
  @ApiOkResponse({ schema: kitItemResponse })
  @RequirePermissions('assets:write')
  async updateItem(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('kitId') kitId: string,
    @Param('itemId') itemId: string,
    @Body(new ZodValidationPipe(updateKitItemSchema)) body: UpdateKitItemInput,
  ) {
    return this.kits.updateItem(ctx, user.id, kitId, itemId, body);
  }

  @Delete(':kitId/items/:itemId')
  @ApiOperation({ operationId: 'removeKitItem', description: 'Requires assets:write.' })
  @ApiOkResponse({ schema: okResponse })
  @RequirePermissions('assets:write')
  @HttpCode(HttpStatus.OK)
  async removeItem(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('kitId') kitId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.kits.removeItem(ctx, user.id, kitId, itemId);
  }
}

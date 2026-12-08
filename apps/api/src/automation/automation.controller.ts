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
import { AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS } from '@assetnest/domain';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CurrentWorkspace } from '../auth/current-workspace.decorator.js';
import { RequirePermissions } from '../auth/permissions.decorator.js';
import type { PublicUser } from '../auth/auth.service.js';
import type { WorkspaceContext } from '../auth/workspace.guard.js';
import { ApiProblemResponse, openApiSchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import {
  createAutomationRuleSchema,
  updateAutomationRuleSchema,
  type CreateAutomationRuleInput,
  type UpdateAutomationRuleInput,
} from './automation.dto.js';
import { AutomationService } from './automation.service.js';

const ruleShape = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  name: z.string(),
  triggerKind: z.enum(AUTOMATION_TRIGGERS),
  conditionJson: z.record(z.string(), z.unknown()),
  actionKind: z.enum(AUTOMATION_ACTIONS),
  actionJson: z.record(z.string(), z.unknown()),
  enabled: z.boolean(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const listRulesResponse = openApiSchema(z.object({ automationRules: z.array(ruleShape) }));
const ruleResponse = openApiSchema(ruleShape);
const okResponse = openApiSchema(z.object({ ok: z.literal(true) }));

/** Automation rule administration. Requires integrations:manage. */
@ApiTags('Automations')
@ApiSecurity('bearer')
@ApiSecurity('cookieAuth')
@ApiProblemResponse()
@Controller({ path: 'workspaces/:workspaceId/automation-rules', version: '1' })
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get()
  @ApiOperation({ operationId: 'listAutomationRules', description: 'Requires integrations:manage.' })
  @ApiOkResponse({ schema: listRulesResponse })
  @RequirePermissions('integrations:manage')
  async list(@CurrentWorkspace() ctx: WorkspaceContext) {
    return this.automation.list(ctx);
  }

  @Post()
  @ApiOperation({ operationId: 'createAutomationRule', description: 'Requires integrations:manage.' })
  @ApiBody({ schema: openApiSchema(createAutomationRuleSchema, 'input') })
  @ApiCreatedResponse({ schema: ruleResponse })
  @RequirePermissions('integrations:manage')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Body(new ZodValidationPipe(createAutomationRuleSchema)) body: CreateAutomationRuleInput,
  ) {
    return this.automation.create(ctx, user.id, body);
  }

  @Patch(':ruleId')
  @ApiOperation({ operationId: 'updateAutomationRule', description: 'Requires integrations:manage.' })
  @ApiBody({ schema: openApiSchema(updateAutomationRuleSchema, 'input') })
  @ApiOkResponse({ schema: ruleResponse })
  @RequirePermissions('integrations:manage')
  async update(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('ruleId') ruleId: string,
    @Body(new ZodValidationPipe(updateAutomationRuleSchema)) body: UpdateAutomationRuleInput,
  ) {
    return this.automation.update(ctx, user.id, ruleId, body);
  }

  @Delete(':ruleId')
  @ApiOperation({ operationId: 'deleteAutomationRule', description: 'Requires integrations:manage.' })
  @ApiOkResponse({ schema: okResponse })
  @RequirePermissions('integrations:manage')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentWorkspace() ctx: WorkspaceContext,
    @CurrentUser() user: PublicUser,
    @Param('ruleId') ruleId: string,
  ) {
    return this.automation.remove(ctx, user.id, ruleId);
  }
}

import { z } from 'zod';
import { AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS, WORKSPACE_ROLES } from '@assetnest/domain';

export const createAutomationRuleSchema = z.object({
  name: z.string().trim().min(1, 'Rule name is required').max(200),
  triggerKind: z.enum(AUTOMATION_TRIGGERS),
  /** Flat string-equality condition over outbox payload fields. */
  condition: z.record(z.string(), z.string()).default({}),
  actionKind: z.enum(AUTOMATION_ACTIONS),
  /**
   * notify: `{ roles?: WorkspaceRole[] }` (default owner/admin/manager).
   * webhook: `{ subscriptionId: uuid }` (must belong to this workspace).
   */
  action: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean().default(true),
});
export type CreateAutomationRuleInput = z.infer<typeof createAutomationRuleSchema>;

export const updateAutomationRuleSchema = createAutomationRuleSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field must be provided');
export type UpdateAutomationRuleInput = z.infer<typeof updateAutomationRuleSchema>;

export function validateAutomationAction(actionKind: string, action: Record<string, unknown>): string | null {
  if (actionKind === 'notify') {
    const roles = action['roles'];
    if (roles === undefined) return null;
    if (!Array.isArray(roles) || roles.length === 0)
      return 'notify.roles must be a non-empty array when provided';
    if (!roles.every((r) => typeof r === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(r))) {
      return `notify.roles must contain only: ${WORKSPACE_ROLES.join(', ')}`;
    }
    return null;
  }
  if (actionKind === 'webhook') {
    const subscriptionId = action['subscriptionId'];
    if (typeof subscriptionId !== 'string' || subscriptionId.length === 0) {
      return 'webhook.subscriptionId is required';
    }
    return null;
  }
  return 'Unknown automation action';
}

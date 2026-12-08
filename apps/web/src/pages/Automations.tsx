import type { OperationOptions, OperationResult } from '@assetnest/sdk';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Workflow } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Select } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { useToast } from '../components/ui/toast';
import { api, isApiError } from '../lib/api';
import { useSelectedWorkspace } from '../lib/use-selected-workspace';

type TriggerKind = OperationOptions<'createAutomationRule'>['body']['triggerKind'];
type ActionKind = OperationOptions<'createAutomationRule'>['body']['actionKind'];

const TRIGGERS: ReadonlyArray<{ value: TriggerKind; label: string }> = [
  { value: 'asset.created', label: 'Asset created' },
  { value: 'asset.updated', label: 'Asset updated' },
  { value: 'asset.assigned', label: 'Asset assigned' },
  { value: 'asset.returned', label: 'Asset returned' },
  { value: 'asset.transferred', label: 'Asset transferred' },
  { value: 'asset.status_changed', label: 'Asset status changed' },
  { value: 'asset.archived', label: 'Asset archived' },
  { value: 'audit.opened', label: 'Audit opened' },
  { value: 'audit.closed', label: 'Audit closed' },
  { value: 'export.completed', label: 'Export completed' },
  { value: 'warranty.expiring', label: 'Warranty expiring' },
  { value: 'warranty.expired', label: 'Warranty expired' },
  { value: 'maintenance.due', label: 'Maintenance due' },
  { value: 'maintenance.overdue', label: 'Maintenance overdue' },
];

const ROLES = ['owner', 'admin', 'manager', 'member', 'auditor'] as const;

export function Automations() {
  const { workspace } = useSelectedWorkspace();
  const workspaceId = workspace?.id;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canManage = workspace?.role === 'owner' || workspace?.role === 'admin';

  const [name, setName] = useState('');
  const [triggerKind, setTriggerKind] = useState<TriggerKind>('asset.status_changed');
  const [conditionKey, setConditionKey] = useState('');
  const [conditionValue, setConditionValue] = useState('');
  const [actionKind, setActionKind] = useState<ActionKind>('notify');
  const [roles, setRoles] = useState<ReadonlyArray<(typeof ROLES)[number]>>(['owner', 'admin', 'manager']);
  const [subscriptionId, setSubscriptionId] = useState('');

  const rulesQuery = useQuery({
    queryKey: ['automation-rules', workspaceId],
    enabled: canManage && workspaceId !== undefined,
    queryFn: () =>
      api.get<OperationResult<'listAutomationRules'>>(`/workspaces/${workspaceId}/automation-rules`),
  });

  const webhooksQuery = useQuery({
    queryKey: ['webhooks-for-automation', workspaceId],
    enabled: canManage && workspaceId !== undefined,
    queryFn: () => api.get<OperationResult<'listWebhooks'>>(`/workspaces/${workspaceId}/webhooks`),
  });

  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ['automation-rules', workspaceId] });

  const createRule = useMutation({
    mutationFn: () =>
      api.post<OperationResult<'createAutomationRule'>>(`/workspaces/${workspaceId}/automation-rules`, {
        name: name.trim(),
        triggerKind,
        condition:
          conditionKey.trim() && conditionValue.trim()
            ? { [conditionKey.trim()]: conditionValue.trim() }
            : {},
        actionKind,
        action: actionKind === 'notify' ? { roles: [...roles] } : { subscriptionId },
        enabled: true,
      }),
    onSuccess: () => {
      setName('');
      setConditionKey('');
      setConditionValue('');
      invalidate();
      toast({ title: 'Automation rule created', variant: 'success' });
    },
    onError: (error) =>
      toast({
        title: 'Could not create rule',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const patchRule = useMutation({
    mutationFn: (request: { id: string; enabled: boolean }) =>
      api.patch(`/workspaces/${workspaceId}/automation-rules/${request.id}`, {
        enabled: request.enabled,
      }),
    onSuccess: invalidate,
    onError: (error) =>
      toast({
        title: 'Could not update rule',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const deleteRule = useMutation({
    mutationFn: (id: string) => api.delete(`/workspaces/${workspaceId}/automation-rules/${id}`),
    onSuccess: invalidate,
    onError: (error) =>
      toast({
        title: 'Could not delete rule',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    if (actionKind === 'webhook' && !subscriptionId) {
      toast({ title: 'Choose a webhook subscription first', variant: 'warning' });
      return;
    }
    createRule.mutate();
  };

  if (!workspaceId) {
    return (
      <EmptyState
        icon={Workflow}
        title="Create a workspace first"
        description="Automation rules live inside a workspace."
        actionLabel="Go to Settings"
        actionHref="/settings"
      />
    );
  }

  if (!canManage) {
    return (
      <EmptyState
        icon={Workflow}
        title="Automation access required"
        description="Only workspace owners and admins can manage automation rules."
      />
    );
  }

  const rules = rulesQuery.data?.automationRules ?? [];
  const subscriptions = webhooksQuery.data?.webhooks ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Automations"
        description="When an event happens, notify people or fire a signed webhook. Rules evaluate in the worker — retries never duplicate alerts or deliveries."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">New rule</CardTitle>
          <CardDescription>
            An optional condition narrows firing to events whose payload field equals the value (for example{' '}
            <span className="font-mono">status = lost</span>).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-3">
              <div className="flex min-w-52 flex-1 flex-col gap-1.5">
                <Label htmlFor="auto-name">Rule name</Label>
                <Input
                  id="auto-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Alert admins when an asset is lost"
                  required
                />
              </div>
              <div className="flex min-w-52 flex-col gap-1.5">
                <Label htmlFor="auto-trigger">When this happens</Label>
                <Select
                  id="auto-trigger"
                  value={triggerKind}
                  onChange={(event) => setTriggerKind(event.target.value as TriggerKind)}
                >
                  {TRIGGERS.map((trigger) => (
                    <option key={trigger.value} value={trigger.value}>
                      {trigger.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex min-w-40 flex-col gap-1.5">
                <Label htmlFor="auto-action">Then</Label>
                <Select
                  id="auto-action"
                  value={actionKind}
                  onChange={(event) => setActionKind(event.target.value as ActionKind)}
                >
                  <option value="notify">Notify members (in-app alerts)</option>
                  <option value="webhook">Fire a webhook subscription</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="auto-condition-key">Condition field (optional)</Label>
                <Input
                  id="auto-condition-key"
                  value={conditionKey}
                  onChange={(event) => setConditionKey(event.target.value)}
                  placeholder="status"
                  className="w-40"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="auto-condition-value">Equals</Label>
                <Input
                  id="auto-condition-value"
                  value={conditionValue}
                  onChange={(event) => setConditionValue(event.target.value)}
                  placeholder="lost"
                  className="w-40"
                />
              </div>
            </div>

            {actionKind === 'notify' ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium text-foreground">Notify roles</legend>
                <div className="flex flex-wrap gap-4">
                  {ROLES.map((role) => (
                    <label key={role} className="flex items-center gap-2 text-sm text-foreground">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-border accent-accent"
                        checked={roles.includes(role)}
                        onChange={(event) =>
                          setRoles((current) =>
                            event.target.checked
                              ? [...current, role]
                              : current.filter((candidate) => candidate !== role),
                          )
                        }
                      />
                      <span className="capitalize">{role}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <div className="flex max-w-md flex-col gap-1.5">
                <Label htmlFor="auto-subscription">Webhook subscription</Label>
                <Select
                  id="auto-subscription"
                  value={subscriptionId}
                  onChange={(event) => setSubscriptionId(event.target.value)}
                  required={actionKind === 'webhook'}
                >
                  <option value="">Choose a subscription…</option>
                  {subscriptions.map((subscription) => (
                    <option key={subscription.id} value={subscription.id}>
                      {subscription.description ?? subscription.url}
                    </option>
                  ))}
                </Select>
                {subscriptions.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No subscriptions yet — create one under Integrations first.
                  </p>
                )}
              </div>
            )}

            <Button type="submit" size="md" className="w-fit" disabled={!name.trim() || createRule.isPending}>
              <Plus aria-hidden="true" className="h-4 w-4" />
              {createRule.isPending ? 'Creating…' : 'Create rule'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {rulesQuery.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading rules…
            </p>
          ) : rulesQuery.isError ? (
            <p role="alert" className="text-sm text-danger">
              Could not load automation rules.
            </p>
          ) : rules.length === 0 ? (
            <EmptyState
              icon={Workflow}
              title="No automation rules yet"
              description="Create a rule above — for example alerting admins whenever an asset is marked lost."
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {rules.map((rule) => (
                <li key={rule.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{rule.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      On {rule.triggerKind} → {rule.actionKind}
                      {Object.keys(rule.conditionJson).length > 0 &&
                        ` where ${Object.entries(rule.conditionJson)
                          .map(([key, value]) => `${key} = ${String(value)}`)
                          .join(', ')}`}
                    </span>
                  </span>
                  <Badge variant={rule.enabled ? 'success' : 'warning'}>
                    {rule.enabled ? 'enabled' : 'paused'}
                  </Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={patchRule.isPending}
                    onClick={() => patchRule.mutate({ id: rule.id, enabled: !rule.enabled })}
                  >
                    {rule.enabled ? 'Pause' : 'Resume'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete rule ${rule.name}`}
                    disabled={deleteRule.isPending}
                    onClick={() => deleteRule.mutate(rule.id)}
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

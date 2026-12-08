import type { OperationOptions, OperationResult } from '@assetnest/sdk';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Link2, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Select } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { useToast } from '../components/ui/toast';
import { api, isApiError } from '../lib/api';
import { assetsApi } from '../lib/assets-api';
import { useSelectedWorkspace } from '../lib/use-selected-workspace';

type CreateKitBody = OperationOptions<'createKit'>['body'];

export function Kits() {
  const { workspace } = useSelectedWorkspace();
  const workspaceId = workspace?.id;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canWrite = ['owner', 'admin', 'manager'].includes(workspace?.role ?? '');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [containerAssetId, setContainerAssetId] = useState('');

  const kitsQuery = useQuery({
    queryKey: ['kits', workspaceId],
    enabled: workspaceId !== undefined,
    queryFn: () => api.get<OperationResult<'listKits'>>(`/workspaces/${workspaceId}/kits`),
  });

  const assetsQuery = useQuery({
    queryKey: ['assets-for-kit', workspaceId],
    enabled: canWrite && workspaceId !== undefined,
    queryFn: () => assetsApi.list(workspaceId, { page: 1, pageSize: 100 }),
  });

  const createKit = useMutation({
    mutationFn: (body: CreateKitBody) =>
      api.post<OperationResult<'createKit'>>(`/workspaces/${workspaceId}/kits`, body),
    onSuccess: () => {
      setName('');
      setDescription('');
      setContainerAssetId('');
      void queryClient.invalidateQueries({ queryKey: ['kits', workspaceId] });
      toast({ title: 'Kit created', variant: 'success' });
    },
    onError: (error) =>
      toast({
        title: 'Could not create kit',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    createKit.mutate({
      name: name.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(containerAssetId ? { containerAssetId } : {}),
    });
  };

  if (!workspaceId) {
    return (
      <EmptyState
        icon={Boxes}
        title="Create a workspace first"
        description="Kits live inside a workspace."
        actionLabel="Go to Settings"
        actionHref="/settings"
      />
    );
  }

  const kits = kitsQuery.data?.kits ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Kits & collections"
        description="Group assets that travel or belong together — a camera bag and its contents, a workstation set, a loaner box."
      />

      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New kit</CardTitle>
            <CardDescription>
              Optionally anchor the kit to a container asset (the bag/case itself).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
              <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                <Label htmlFor="kit-name">Name</Label>
                <Input
                  id="kit-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Camera kit A"
                  required
                />
              </div>
              <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                <Label htmlFor="kit-description">Description</Label>
                <Input
                  id="kit-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Optional notes"
                />
              </div>
              <div className="flex min-w-48 flex-col gap-1.5">
                <Label htmlFor="kit-container">Container asset</Label>
                <Select
                  id="kit-container"
                  value={containerAssetId}
                  onChange={(event) => setContainerAssetId(event.target.value)}
                >
                  <option value="">None</option>
                  {(assetsQuery.data?.items ?? []).map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.assetTag} — {asset.displayName}
                    </option>
                  ))}
                </Select>
              </div>
              <Button type="submit" size="md" disabled={!name.trim() || createKit.isPending}>
                <Plus aria-hidden="true" className="h-4 w-4" />
                {createKit.isPending ? 'Creating…' : 'Create kit'}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="pt-6">
          {kitsQuery.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading kits…
            </p>
          ) : kitsQuery.isError ? (
            <p role="alert" className="text-sm text-danger">
              Could not load kits. Try again in a moment.
            </p>
          ) : kits.length === 0 ? (
            <EmptyState
              icon={Boxes}
              title="No kits yet"
              description="Create a kit to group assets that belong together with quantities."
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {kits.map((kit) => (
                <li key={kit.id} className="flex flex-wrap items-center gap-3 py-3">
                  <Link
                    to={`/kits/${kit.id}`}
                    className="min-w-0 flex-1 text-sm font-medium text-accent hover:underline"
                  >
                    <span className="truncate">{kit.name}</span>
                  </Link>
                  {kit.description && (
                    <span className="hidden max-w-64 truncate text-xs text-muted-foreground md:inline">
                      {kit.description}
                    </span>
                  )}
                  <Badge variant="neutral">
                    {kit.itemCount} item{kit.itemCount === 1 ? '' : 's'}
                  </Badge>
                  {kit.containerAssetId && (
                    <Link
                      to={`/assets/${kit.containerAssetId}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <Link2 aria-hidden="true" className="h-3 w-3" />
                      container
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import type { OperationResult } from '@assetnest/sdk';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Boxes, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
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

type KitDetailResult = OperationResult<'getKit'>;
type KitItem = KitDetailResult['items'][number];

function KitItemRow({
  item,
  kitId,
  workspaceId,
  canWrite,
}: {
  item: KitItem;
  kitId: string;
  workspaceId: string;
  canWrite: boolean;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [quantity, setQuantity] = useState(String(item.quantity));

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['kit', workspaceId, kitId] });
    void queryClient.invalidateQueries({ queryKey: ['kits', workspaceId] });
  };

  const updateItem = useMutation({
    mutationFn: (nextQuantity: number) =>
      api.patch(`/workspaces/${workspaceId}/kits/${kitId}/items/${item.id}`, {
        quantity: nextQuantity,
      }),
    onSuccess: invalidate,
    onError: (error) =>
      toast({
        title: 'Could not update quantity',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const removeItem = useMutation({
    mutationFn: () => api.delete(`/workspaces/${workspaceId}/kits/${kitId}/items/${item.id}`),
    onSuccess: invalidate,
    onError: (error) =>
      toast({
        title: 'Could not remove item',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <Link
        to={`/assets/${item.assetId}`}
        className="w-28 shrink-0 font-mono text-xs font-semibold text-accent hover:underline"
      >
        {item.assetTag}
      </Link>
      <span className="min-w-0 flex-1 truncate text-sm">{item.displayName}</span>
      <Badge variant="outline">{item.status}</Badge>
      {canWrite ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            const next = Number.parseInt(quantity, 10);
            if (Number.isInteger(next) && next >= 1 && next !== item.quantity) updateItem.mutate(next);
          }}
        >
          <Label htmlFor={`kit-qty-${item.id}`} className="sr-only">
            Quantity for {item.assetTag}
          </Label>
          <Input
            id={`kit-qty-${item.id}`}
            type="number"
            min={1}
            className="h-9 w-20"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={updateItem.isPending}>
            Save
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ${item.assetTag} from kit`}
            disabled={removeItem.isPending}
            onClick={() => removeItem.mutate()}
          >
            <Trash2 aria-hidden="true" className="h-4 w-4" />
          </Button>
        </form>
      ) : (
        <Badge variant="neutral">×{item.quantity}</Badge>
      )}
    </li>
  );
}

export function KitDetail() {
  const { kitId } = useParams<{ kitId: string }>();
  const { workspace } = useSelectedWorkspace();
  const workspaceId = workspace?.id;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const navigate = useNavigate();
  const canWrite = ['owner', 'admin', 'manager'].includes(workspace?.role ?? '');

  const [assetId, setAssetId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [deleteOpen, setDeleteOpen] = useState(false);

  const kitQuery = useQuery({
    queryKey: ['kit', workspaceId, kitId],
    enabled: workspaceId !== undefined && kitId !== undefined,
    queryFn: () => api.get<KitDetailResult>(`/workspaces/${workspaceId}/kits/${kitId}`),
  });

  const assetsQuery = useQuery({
    queryKey: ['assets-for-kit', workspaceId],
    enabled: canWrite && workspaceId !== undefined,
    queryFn: () => assetsApi.list(workspaceId, { page: 1, pageSize: 100 }),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['kit', workspaceId, kitId] });
    void queryClient.invalidateQueries({ queryKey: ['kits', workspaceId] });
  };

  const addItem = useMutation({
    mutationFn: () =>
      api.post(`/workspaces/${workspaceId}/kits/${kitId}/items`, {
        assetId,
        quantity: Math.max(1, Number.parseInt(quantity, 10) || 1),
      }),
    onSuccess: () => {
      setAssetId('');
      setQuantity('1');
      invalidate();
    },
    onError: (error) =>
      toast({
        title: 'Could not add item',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const deleteKit = useMutation({
    mutationFn: () => api.delete(`/workspaces/${workspaceId}/kits/${kitId}`),
    onSuccess: () => {
      setDeleteOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['kits', workspaceId] });
      navigate('/kits');
    },
    onError: (error) => {
      setDeleteOpen(false);
      toast({
        title: 'Could not delete kit',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      });
    },
  });

  const submitAdd = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (assetId) addItem.mutate();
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

  const kit = kitQuery.data;
  const isMissing = isApiError(kitQuery.error) && kitQuery.error.status === 404;

  return (
    <div className="flex flex-col gap-4">
      <Link
        to="/kits"
        className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Back to kits
      </Link>

      {kitQuery.isLoading && (
        <p
          role="status"
          className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-muted-foreground"
        >
          Loading kit…
        </p>
      )}
      {kitQuery.isError && (
        <EmptyState
          icon={Boxes}
          title={isMissing ? 'Kit not found' : 'Could not load kit'}
          description={
            isMissing ? 'Check that the link belongs to your active workspace.' : 'Try again in a moment.'
          }
          actionLabel="Back to kits"
          actionHref="/kits"
        />
      )}

      {kit && (
        <>
          <PageHeader
            title={kit.name}
            description={kit.description ?? 'Asset collection in this workspace.'}
            actions={
              canWrite ? (
                <Button variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
                  Delete kit
                </Button>
              ) : undefined
            }
          />

          {canWrite && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Add asset</CardTitle>
                <CardDescription>Assets already in the kit are rejected with an explanation.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={submitAdd} className="flex flex-wrap items-end gap-3">
                  <div className="flex min-w-56 flex-1 flex-col gap-1.5">
                    <Label htmlFor="kit-item-asset">Asset</Label>
                    <Select
                      id="kit-item-asset"
                      value={assetId}
                      onChange={(event) => setAssetId(event.target.value)}
                      required
                    >
                      <option value="">Choose an asset…</option>
                      {(assetsQuery.data?.items ?? [])
                        .filter((asset) => !kit.items.some((item) => item.assetId === asset.id))
                        .map((asset) => (
                          <option key={asset.id} value={asset.id}>
                            {asset.assetTag} — {asset.displayName}
                          </option>
                        ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="kit-item-quantity">Quantity</Label>
                    <Input
                      id="kit-item-quantity"
                      type="number"
                      min={1}
                      className="w-24"
                      value={quantity}
                      onChange={(event) => setQuantity(event.target.value)}
                    />
                  </div>
                  <Button type="submit" size="md" disabled={assetId === '' || addItem.isPending}>
                    <Plus aria-hidden="true" className="h-4 w-4" />
                    {addItem.isPending ? 'Adding…' : 'Add item'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Contents ({kit.items.length} asset{kit.items.length === 1 ? '' : 's'})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {kit.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">This kit is empty. Add assets above.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {kit.items.map((item) => (
                    <KitItemRow
                      key={item.id}
                      item={item}
                      kitId={kit.id}
                      workspaceId={workspaceId}
                      canWrite={canWrite}
                    />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {deleteOpen && (
            <ConfirmDialog
              open
              onClose={() => setDeleteOpen(false)}
              onConfirm={() => deleteKit.mutate()}
              title={`Delete “${kit.name}”?`}
              description="The kit grouping is removed. The assets themselves are not deleted."
              confirmLabel="Delete kit"
              tone="danger"
            />
          )}
        </>
      )}
    </div>
  );
}

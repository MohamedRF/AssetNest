import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Cpu, Moon, Monitor, Sun, Trash2, type LucideIcon } from 'lucide-react';
import type { OperationResult } from '@assetnest/sdk';
import { PageHeader } from '../components/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { useToast } from '../components/ui/toast';
import { cn } from '../lib/utils';
import { getTheme, setTheme, type Theme } from '../lib/theme';
import { api, isApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useSelectedWorkspace } from '../lib/use-selected-workspace';
import { AiConnectionsCard } from './AiConnectionsCard';
import { WorkspacePoliciesCard } from './WorkspacePoliciesCard';

function WorkspaceCard() {
  const { workspaces, refresh } = useAuth();
  const { workspace, selectWorkspace } = useSelectedWorkspace();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'home' | 'office'>('office');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const created = await api.post<{ id: string; name: string }>('/workspaces', {
        name: name.trim(),
        mode,
      });
      await refresh();
      selectWorkspace(created.id);
      toast({ title: `Workspace "${created.name}" created`, variant: 'success' });
      setName('');
    } catch (err) {
      setError(isApiError(err) ? err.detail : 'Could not create the workspace. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3 space-y-0">
        <Building2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <CardTitle>Workspace</CardTitle>
          <CardDescription>
            Create workspaces and switch context. Each workspace is isolated — members, assets and history
            never mix.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {workspace && (
          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3">
            <p className="text-xs font-medium uppercase leading-5 text-muted-foreground">Current workspace</p>
            <p className="text-sm font-semibold text-foreground">{workspace.name}</p>
            <p className="text-xs capitalize text-muted-foreground">
              {workspace.mode} mode · your role: {workspace.role}
            </p>
          </div>
        )}
        <form onSubmit={onCreate} className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-[12rem] flex-1 flex-col gap-1.5">
            <Label htmlFor="new-workspace-name">New workspace</Label>
            <Input
              id="new-workspace-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Home, Acme Office"
              required
              minLength={1}
              maxLength={120}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-workspace-mode">Mode</Label>
            <Select
              id="new-workspace-mode"
              value={mode}
              onChange={(event) => setMode(event.target.value as 'home' | 'office')}
            >
              <option value="office">Office</option>
              <option value="home">Home</option>
            </Select>
          </div>
          <Button type="submit" disabled={creating || name.trim().length === 0}>
            Create
          </Button>
        </form>
        {error !== null && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        {workspaces.length > 1 && (
          <p className="text-xs leading-5 text-muted-foreground">
            You belong to {workspaces.length} workspaces — switch between them from the top bar.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Category catalog; the optional useful life drives informational depreciation. */
function CategoriesCard({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [usefulLifeYears, setUsefulLifeYears] = useState('');

  const categoriesQuery = useQuery({
    queryKey: ['categories', workspaceId],
    queryFn: () => api.get<OperationResult<'listCategories'>>(`/workspaces/${workspaceId}/categories`),
  });

  const createCategory = useMutation({
    mutationFn: () => {
      const life = Number.parseInt(usefulLifeYears, 10);
      return api.post<OperationResult<'createCategory'>>(`/workspaces/${workspaceId}/categories`, {
        name: name.trim(),
        ...(Number.isInteger(life) && life >= 1 && life <= 50 ? { usefulLifeYears: life } : {}),
      });
    },
    onSuccess: () => {
      setName('');
      setUsefulLifeYears('');
      void queryClient.invalidateQueries({ queryKey: ['categories', workspaceId] });
      toast({ title: 'Category created', variant: 'success' });
    },
    onError: (error) =>
      toast({
        title: 'Could not create category',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim()) createCategory.mutate();
  };

  const categories = categoriesQuery.data?.categories ?? [];

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3 space-y-0">
        <Building2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <CardTitle>Categories</CardTitle>
          <CardDescription>
            Optionally set a useful life (years) per category — asset detail then shows an informational
            straight-line book value.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {categories.length === 0 ? (
          <p className="text-sm text-muted-foreground">No categories yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {categories.map((category) => {
              const life = (category.schemaJson as { usefulLifeYears?: unknown } | null)?.usefulLifeYears;
              return (
                <li key={category.id} className="flex items-center gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{category.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {typeof life === 'number' ? `${life} yr life` : 'no life set'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-40 flex-1 flex-col gap-1.5">
            <Label htmlFor="category-name">New category</Label>
            <Input
              id="category-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Laptops"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="category-life">Useful life (years)</Label>
            <Input
              id="category-life"
              type="number"
              min={1}
              max={50}
              className="w-28"
              value={usefulLifeYears}
              onChange={(event) => setUsefulLifeYears(event.target.value)}
              placeholder="4"
            />
          </div>
          <Button type="submit" disabled={!name.trim() || createCategory.isPending}>
            Add
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** Maker/model catalog used by the asset form's model select. */
function AssetModelsCard({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [maker, setMaker] = useState('');
  const [modelName, setModelName] = useState('');
  const [categoryId, setCategoryId] = useState('');

  const modelsQuery = useQuery({
    queryKey: ['asset-models', workspaceId],
    queryFn: () => api.get<OperationResult<'listAssetModels'>>(`/workspaces/${workspaceId}/asset-models`),
  });
  const categoriesQuery = useQuery({
    queryKey: ['categories', workspaceId],
    queryFn: () => api.get<OperationResult<'listCategories'>>(`/workspaces/${workspaceId}/categories`),
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['asset-models', workspaceId] });

  const createModel = useMutation({
    mutationFn: () =>
      api.post<OperationResult<'createAssetModel'>>(`/workspaces/${workspaceId}/asset-models`, {
        maker: maker.trim(),
        modelName: modelName.trim(),
        ...(categoryId ? { categoryId } : {}),
      }),
    onSuccess: () => {
      setMaker('');
      setModelName('');
      setCategoryId('');
      invalidate();
      toast({ title: 'Asset model added', variant: 'success' });
    },
    onError: (error) =>
      toast({
        title: 'Could not add model',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const deleteModel = useMutation({
    mutationFn: (modelId: string) => api.delete(`/workspaces/${workspaceId}/asset-models/${modelId}`),
    onSuccess: invalidate,
    onError: (error) =>
      toast({
        title: 'Could not delete model',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (maker.trim() && modelName.trim()) createModel.mutate();
  };

  const models = modelsQuery.data?.assetModels ?? [];

  return (
    <Card>
      <CardHeader className="flex-row items-start gap-3 space-y-0">
        <Cpu aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <CardTitle>Asset models</CardTitle>
          <CardDescription>Maker/model pairs offered when registering assets.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {models.length === 0 ? (
          <p className="text-sm text-muted-foreground">No models yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {models.map((model) => (
              <li key={model.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {model.maker} {model.modelName}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Delete model ${model.maker} ${model.modelName}`}
                  disabled={deleteModel.isPending}
                  onClick={() => deleteModel.mutate(model.id)}
                >
                  <Trash2 aria-hidden="true" className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-32 flex-1 flex-col gap-1.5">
            <Label htmlFor="model-maker">Maker</Label>
            <Input
              id="model-maker"
              value={maker}
              onChange={(event) => setMaker(event.target.value)}
              placeholder="Dell"
              required
            />
          </div>
          <div className="flex min-w-32 flex-1 flex-col gap-1.5">
            <Label htmlFor="model-name">Model</Label>
            <Input
              id="model-name"
              value={modelName}
              onChange={(event) => setModelName(event.target.value)}
              placeholder="Latitude 7440"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="model-category">Category (optional)</Label>
            <Select
              id="model-category"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">None</option>
              {(categoriesQuery.data?.categories ?? []).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </div>
          <Button type="submit" disabled={!maker.trim() || !modelName.trim() || createModel.isPending}>
            Add
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

const THEME_OPTIONS: ReadonlyArray<{ value: Theme; label: string; icon: LucideIcon }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const;

export function Settings() {
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const { workspace } = useSelectedWorkspace();

  const chooseTheme = (next: Theme) => {
    setTheme(next);
    setThemeState(next);
  };

  return (
    <div className="flex flex-col">
      <PageHeader
        title="Settings"
        description="Change your appearance preferences and manage your workspace."
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-start gap-3 space-y-0">
            <Sun aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div className="flex flex-col gap-1">
              <CardTitle>Appearance</CardTitle>
              <CardDescription>Light, dark or follow your operating system.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Color theme">
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={theme === option.value}
                  onClick={() => chooseTheme(option.value)}
                  className={cn(
                    'inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-medium transition-colors',
                    theme === option.value
                      ? 'border-accent bg-accent-subtle text-accent-subtle-foreground'
                      : 'border-border bg-surface text-foreground hover:bg-muted',
                  )}
                >
                  <option.icon aria-hidden="true" className="h-4 w-4" />
                  {option.label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <WorkspaceCard />

        {(workspace?.role === 'owner' || workspace?.role === 'admin') && (
          <WorkspacePoliciesCard key={workspace.id} workspaceId={workspace.id} />
        )}

        {workspace &&
          (workspace.role === 'owner' || workspace.role === 'admin' || workspace.role === 'manager') && (
            <>
              <CategoriesCard key={`categories-${workspace.id}`} workspaceId={workspace.id} />
              <AssetModelsCard key={`models-${workspace.id}`} workspaceId={workspace.id} />
            </>
          )}

        <AiConnectionsCard
          key={workspace?.id}
          workspaceId={workspace?.id}
          canConfigure={workspace?.role === 'owner' || workspace?.role === 'admin'}
        />
      </div>
    </div>
  );
}

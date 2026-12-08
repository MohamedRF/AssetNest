import type { OperationOptions, OperationResult } from '@assetnest/sdk';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Download,
  FilePlus2,
  Loader2,
  ShieldCheck,
  Wrench,
  FileSpreadsheet,
  Trash2,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Select } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { useToast } from '../components/ui/toast';
import { api, getApiBaseUrl, isApiError } from '../lib/api';
import { useSelectedWorkspace } from '../lib/use-selected-workspace';

type ReportKind = OperationOptions<'createExport'>['body']['report'];
type ExportFormat = NonNullable<OperationOptions<'createExport'>['body']['format']>;
type ScheduleCadence = OperationOptions<'createScheduledExport'>['body']['cadence'];

const REPORTS: ReadonlyArray<{
  kind: ReportKind;
  title: string;
  description: string;
  icon: typeof FileSpreadsheet;
}> = [
  {
    kind: 'assets',
    title: 'Asset register',
    description: 'Asset tags, serial numbers, status, condition, locations, and purchase details.',
    icon: FileSpreadsheet,
  },
  {
    kind: 'warranties',
    title: 'Warranty coverage',
    description: 'Warranty providers, coverage dates, and expiry status.',
    icon: ShieldCheck,
  },
  {
    kind: 'maintenance',
    title: 'Maintenance records',
    description: 'Service history with vendor, cost, and currency.',
    icon: Wrench,
  },
];

export function Reports() {
  const { workspace } = useSelectedWorkspace();
  const workspaceId = workspace?.id;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Effective permission for report/export access in this workspace. Members
  // (and anyone without reports:read) must not fetch or see export metadata.
  const canRead =
    workspace?.role === 'owner' ||
    workspace?.role === 'admin' ||
    workspace?.role === 'manager' ||
    workspace?.role === 'auditor';

  const exportsQuery = useQuery({
    queryKey: ['exports', workspaceId],
    enabled: canRead && workspaceId !== undefined,
    queryFn: () => api.get<OperationResult<'listExports'>>(`/workspaces/${workspaceId}/exports`),
  });

  const exportsEnabled = exportsQuery.data?.policy?.enabled ?? true;
  const exportMaxAgeDays = exportsQuery.data?.policy?.maxAgeDays ?? null;

  const generate = useMutation({
    mutationFn: (request: { report: ReportKind; format: ExportFormat }) =>
      api.post<OperationResult<'createExport'>>(`/workspaces/${workspaceId}/exports`, request),
    onSuccess: async (created) => {
      toast({ title: 'Report generated', description: 'Your download has started.', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['exports', workspaceId] });
      // Trigger the download immediately for convenience.
      const anchor = document.createElement('a');
      anchor.href = created.downloadUrl;
      anchor.download = `assetnest-export.${created.format}`;
      anchor.click();
    },
    onError: (error) => {
      toast({
        title: 'Could not generate the report',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      });
    },
  });

  const canManageSchedules = workspace?.role === 'owner' || workspace?.role === 'admin';
  const [scheduleReport, setScheduleReport] = useState<ReportKind>('assets');
  const [scheduleFormat, setScheduleFormat] = useState<ExportFormat>('csv');
  const [scheduleCadence, setScheduleCadence] = useState<ScheduleCadence>('weekly');

  const schedulesQuery = useQuery({
    queryKey: ['scheduled-exports', workspaceId],
    enabled: canRead && workspaceId !== undefined,
    queryFn: () =>
      api.get<OperationResult<'listScheduledExports'>>(`/workspaces/${workspaceId}/scheduled-exports`),
  });

  const createSchedule = useMutation({
    mutationFn: () =>
      api.post<OperationResult<'createScheduledExport'>>(`/workspaces/${workspaceId}/scheduled-exports`, {
        report: scheduleReport,
        format: scheduleFormat,
        cadence: scheduleCadence,
        enabled: true,
      }),
    onSuccess: () => {
      toast({
        title: 'Schedule created',
        description: 'The first run happens within a minute.',
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['scheduled-exports', workspaceId] });
    },
    onError: (error) =>
      toast({
        title: 'Could not create schedule',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const patchSchedule = useMutation({
    mutationFn: (request: { id: string; enabled: boolean }) =>
      api.patch(`/workspaces/${workspaceId}/scheduled-exports/${request.id}`, {
        enabled: request.enabled,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['scheduled-exports', workspaceId] }),
    onError: (error) =>
      toast({
        title: 'Could not update schedule',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const deleteSchedule = useMutation({
    mutationFn: (id: string) => api.delete(`/workspaces/${workspaceId}/scheduled-exports/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['scheduled-exports', workspaceId] }),
    onError: (error) =>
      toast({
        title: 'Could not delete schedule',
        description: isApiError(error) ? error.detail : 'Please try again.',
        variant: 'warning',
      }),
  });

  const submitSchedule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    createSchedule.mutate();
  };

  if (!workspaceId) {
    return (
      <EmptyState
        icon={BarChart3}
        title="Create a workspace first"
        description="Reports are workspace-scoped and never aggregate across tenants."
        actionLabel="Go to Settings"
        actionHref="/settings"
      />
    );
  }

  const exports = exportsQuery.data?.exports ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Reports" description="Generate and download CSV reports for this workspace." />

      {!canRead ? (
        <p className="rounded-xl border border-warning/40 bg-warning-subtle p-4 text-sm text-warning-subtle-foreground">
          Your role can view assets but not run exports. Ask an auditor, manager, admin or owner.
        </p>
      ) : exportsQuery.isError ? (
        <p role="alert">Could not load the workspace export policy.</p>
      ) : exportsQuery.isPending ? (
        <p role="status">Loading the workspace export policy…</p>
      ) : !exportsEnabled ? (
        <p className="rounded-xl border border-warning/40 bg-warning-subtle p-4 text-sm text-warning-subtle-foreground">
          Exports are turned off by this workspace’s export policy. An owner or admin can re-enable them in
          Settings.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {REPORTS.map((report) => (
            <Card key={report.kind}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <report.icon aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                  {report.title}
                </CardTitle>
                <CardDescription>{report.description}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate({ report: report.kind, format: 'csv' })}
                >
                  {generate.isPending ? (
                    <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                  ) : (
                    <FilePlus2 aria-hidden="true" className="h-4 w-4" />
                  )}
                  Generate CSV
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate({ report: report.kind, format: 'pdf' })}
                >
                  <FilePlus2 aria-hidden="true" className="h-4 w-4" />
                  Generate PDF
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {canRead && exportsEnabled && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Scheduled exports</CardTitle>
            <CardDescription>
              Recurring reports generated automatically. The first run happens within a minute of creation.
              {canManageSchedules ? '' : ' Only owners and admins can manage schedules.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {canManageSchedules && (
              <form onSubmit={submitSchedule} className="flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="schedule-report">Report</Label>
                  <Select
                    id="schedule-report"
                    value={scheduleReport}
                    onChange={(event) => setScheduleReport(event.target.value as ReportKind)}
                  >
                    {REPORTS.map((report) => (
                      <option key={report.kind} value={report.kind}>
                        {report.title}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="schedule-format">Format</Label>
                  <Select
                    id="schedule-format"
                    value={scheduleFormat}
                    onChange={(event) => setScheduleFormat(event.target.value as ExportFormat)}
                  >
                    <option value="csv">CSV</option>
                    <option value="pdf">PDF</option>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="schedule-cadence">Runs</Label>
                  <Select
                    id="schedule-cadence"
                    value={scheduleCadence}
                    onChange={(event) => setScheduleCadence(event.target.value as ScheduleCadence)}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </Select>
                </div>
                <Button type="submit" size="sm" disabled={createSchedule.isPending}>
                  {createSchedule.isPending ? 'Creating…' : 'Add schedule'}
                </Button>
              </form>
            )}
            {schedulesQuery.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">
                Loading schedules…
              </p>
            ) : (schedulesQuery.data?.scheduledExports ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No scheduled exports yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {(schedulesQuery.data?.scheduledExports ?? []).map((schedule) => (
                  <li key={schedule.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="font-medium">
                        {schedule.report} · {schedule.format} · {schedule.cadence}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        Next run {new Date(schedule.nextRunAt).toLocaleString()}
                        {schedule.lastRunAt
                          ? ` · last run ${new Date(schedule.lastRunAt).toLocaleString()}`
                          : ' · not run yet'}
                      </span>
                    </span>
                    <Badge variant={schedule.enabled ? 'success' : 'warning'}>
                      {schedule.enabled ? 'enabled' : 'paused'}
                    </Badge>
                    {schedule.lastExportId && (
                      <a
                        href={`${getApiBaseUrl()}/workspaces/${workspaceId}/exports/${schedule.lastExportId}/download`}
                        download
                        aria-label={`Download latest ${schedule.report} export`}
                        className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <Download aria-hidden="true" className="h-4 w-4" />
                      </a>
                    )}
                    {canManageSchedules && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={patchSchedule.isPending}
                          onClick={() =>
                            patchSchedule.mutate({ id: schedule.id, enabled: !schedule.enabled })
                          }
                        >
                          {schedule.enabled ? 'Pause' : 'Resume'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${schedule.report} schedule`}
                          disabled={deleteSchedule.isPending}
                          onClick={() => deleteSchedule.mutate(schedule.id)}
                        >
                          <Trash2 aria-hidden="true" className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {canRead && exportsQuery.isSuccess && exportsEnabled && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent exports</CardTitle>
            <CardDescription>
              Most recent first — files are private to this workspace.
              {exportMaxAgeDays !== null
                ? ` Files older than ${exportMaxAgeDays} day${exportMaxAgeDays === 1 ? '' : 's'} are hidden and cannot be downloaded.`
                : ''}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {exports.length === 0 && (
              <p className="text-sm text-muted-foreground">No exports yet. Generate one above.</p>
            )}
            <ul className="flex flex-col divide-y divide-border">
              {exports.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <FileSpreadsheet aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {row.report} —{' '}
                    <span className="text-muted-foreground">{new Date(row.createdAt).toLocaleString()}</span>
                  </span>
                  <Badge variant={row.status === 'completed' ? 'success' : 'warning'}>{row.status}</Badge>
                  {row.status === 'completed' && (
                    <a
                      href={`${getApiBaseUrl()}/workspaces/${workspaceId}/exports/${row.id}/download`}
                      download
                      aria-label={`Download ${row.report} export`}
                      className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <Download aria-hidden="true" className="h-4 w-4" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

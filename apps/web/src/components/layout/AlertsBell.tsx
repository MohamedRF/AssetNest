import type { OperationResult } from '@assetnest/sdk';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useSelectedWorkspace } from '../../lib/use-selected-workspace';
import { cn } from '../../lib/utils';

type AlertsResult = OperationResult<'listAlerts'>;
type AlertRow = AlertsResult['alerts'][number];

/** In-app alert inbox: reminder-producer alerts + automation notifications. */
export function AlertsBell() {
  const { workspace } = useSelectedWorkspace();
  const workspaceId = workspace?.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const alertsQuery = useQuery({
    queryKey: ['alerts', workspaceId],
    enabled: workspaceId !== undefined,
    refetchInterval: 30_000,
    queryFn: () => api.get<AlertsResult>(`/workspaces/${workspaceId}/alerts`),
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const markRead = useMutation({
    mutationFn: (alertId: string) => api.post(`/workspaces/${workspaceId}/alerts/${alertId}/read`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['alerts', workspaceId] }),
  });

  const markAllRead = useMutation({
    mutationFn: () => api.post(`/workspaces/${workspaceId}/alerts/read-all`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['alerts', workspaceId] }),
  });

  if (!workspaceId) return null;

  const alerts = alertsQuery.data?.alerts ?? [];
  const unreadCount = alertsQuery.data?.unreadCount ?? 0;

  const openAlert = (alert: AlertRow) => {
    if (alert.readAt === null) markRead.mutate(alert.id);
    setOpen(false);
    if (alert.resourceId && (alert.resourceType === 'asset' || alert.kind.startsWith('asset.'))) {
      navigate(`/assets/${alert.resourceId}`);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Alerts${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
        className="relative flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Bell aria-hidden="true" className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Alerts"
          className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-surface p-2 shadow-lg"
        >
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="text-sm font-semibold text-foreground">Alerts</p>
            {unreadCount > 0 && (
              <button
                type="button"
                className="text-xs font-medium text-accent hover:underline"
                disabled={markAllRead.isPending}
                onClick={() => markAllRead.mutate()}
              >
                Mark all read
              </button>
            )}
          </div>
          {alertsQuery.isLoading ? (
            <p role="status" className="px-2 py-3 text-sm text-muted-foreground">
              Loading alerts…
            </p>
          ) : alerts.length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              No alerts yet. Warranty and maintenance reminders will appear here.
            </p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {alerts.map((alert) => (
                <li key={alert.id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => openAlert(alert)}
                    className={cn(
                      'flex w-full flex-col gap-0.5 rounded-lg px-2 py-2 text-left hover:bg-muted',
                      alert.readAt !== null && 'opacity-60',
                    )}
                  >
                    <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <span className="truncate">{alert.title}</span>
                      {alert.readAt === null && (
                        <span aria-label="Unread" className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                      )}
                    </span>
                    <span className="text-xs leading-5 text-muted-foreground">{alert.body}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {new Date(alert.createdAt).toLocaleString()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

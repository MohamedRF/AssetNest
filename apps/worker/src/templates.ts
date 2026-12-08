import type { AppConfig } from '@assetnest/config';
import type { MailMessage } from './email.js';

export interface OutboxEventLike {
  id: string;
  workspaceId: string;
  kind: string;
  aggregateId: string;
  payloadJson: Record<string, unknown>;
}

function str(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' ? value : undefined;
}

function num(payload: Record<string, unknown>, key: string): number | undefined {
  const value = payload[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Text-only templates by design — no HTML, so no escaping bugs and no
 * tracking pixels. A deep link into the app is included when configured.
 * Reminder producers (warranty/maintenance, Phase 2+/6) reuse this map.
 */
export function renderOutboxEvent(event: OutboxEventLike, config: AppConfig): MailMessage {
  const deepLink = `${config.PUBLIC_APP_URL}/assets/${event.aggregateId}`;
  const assetTag = str(event.payloadJson, 'assetTag') ?? str(event.payloadJson, 'tag');

  switch (event.kind) {
    case 'asset.created':
      return {
        to: '',
        subject: `Asset created${assetTag ? `: ${assetTag}` : ''}`,
        text: `A new asset was added to your workspace.\n\nAsset: ${assetTag ?? event.aggregateId}\n${deepLink}\n`,
      };
    case 'asset.assigned':
      return {
        to: '',
        subject: `Asset assigned${assetTag ? `: ${assetTag}` : ''}`,
        text: `An asset was assigned to a workspace member.\n\nAsset: ${assetTag ?? event.aggregateId}\n${deepLink}\n`,
      };
    case 'asset.returned':
      return {
        to: '',
        subject: `Asset returned${assetTag ? `: ${assetTag}` : ''}`,
        text: `An asset was returned to the pool.\n\nAsset: ${assetTag ?? event.aggregateId}\n${deepLink}\n`,
      };
    case 'asset.transferred':
      return {
        to: '',
        subject: `Asset transferred${assetTag ? `: ${assetTag}` : ''}`,
        text: `An asset moved to a new location.\n\nAsset: ${assetTag ?? event.aggregateId}\n${deepLink}\n`,
      };
    case 'asset.status_changed': {
      const from = str(event.payloadJson, 'from');
      const to = str(event.payloadJson, 'to');
      return {
        to: '',
        subject: `Asset status changed${assetTag ? `: ${assetTag}` : ''}`,
        text: `An asset changed status${from && to ? ` from ${from} to ${to}` : ''}.\n\nAsset: ${assetTag ?? event.aggregateId}\n${deepLink}\n`,
      };
    }
    case 'asset.archived':
      return {
        to: '',
        subject: `Asset archived${assetTag ? `: ${assetTag}` : ''}`,
        text: `An asset was archived. History is retained.\n\nAsset: ${assetTag ?? event.aggregateId}\n${deepLink}\n`,
      };
    case 'warranty.expiring': {
      const provider = str(event.payloadJson, 'provider');
      const expiresOn = str(event.payloadJson, 'expiresOn');
      const days = num(event.payloadJson, 'daysRemaining');
      return {
        to: '',
        subject: `Warranty expiring${assetTag ? `: ${assetTag}` : ''}`,
        text: `A warranty expires soon${provider ? ` (${provider})` : ''}.\n\nAsset: ${assetTag ?? event.aggregateId}\nExpires: ${expiresOn ?? 'unknown'}${days !== undefined ? ` (in ${days} day${days === 1 ? '' : 's'})` : ''}\n${deepLink}\n`,
      };
    }
    case 'warranty.expired': {
      const provider = str(event.payloadJson, 'provider');
      const expiresOn = str(event.payloadJson, 'expiresOn');
      return {
        to: '',
        subject: `Warranty expired${assetTag ? `: ${assetTag}` : ''}`,
        text: `A warranty has expired${provider ? ` (${provider})` : ''}.\n\nAsset: ${assetTag ?? event.aggregateId}\nExpired: ${expiresOn ?? 'unknown'}\n${deepLink}\n`,
      };
    }
    case 'maintenance.due': {
      const title = str(event.payloadJson, 'planTitle');
      const nextDueAt = str(event.payloadJson, 'nextDueAt');
      const days = num(event.payloadJson, 'daysRemaining');
      return {
        to: '',
        subject: `Maintenance due${assetTag ? `: ${assetTag}` : ''}`,
        text: `Maintenance is due soon${title ? `: ${title}` : ''}.\n\nAsset: ${assetTag ?? event.aggregateId}\nDue: ${nextDueAt ?? 'unknown'}${days !== undefined ? ` (in ${days} day${days === 1 ? '' : 's'})` : ''}\n${deepLink}\n`,
      };
    }
    case 'maintenance.overdue': {
      const title = str(event.payloadJson, 'planTitle');
      const nextDueAt = str(event.payloadJson, 'nextDueAt');
      const days = num(event.payloadJson, 'daysRemaining');
      return {
        to: '',
        subject: `Maintenance overdue${assetTag ? `: ${assetTag}` : ''}`,
        text: `Maintenance is overdue${title ? `: ${title}` : ''}.\n\nAsset: ${assetTag ?? event.aggregateId}\nWas due: ${nextDueAt ?? 'unknown'}${days !== undefined ? ` (${Math.abs(days)} day${days === -1 ? '' : 's'} overdue)` : ''}\n${deepLink}\n`,
      };
    }
    default:
      return {
        to: '',
        subject: `AssetNest: ${event.kind}`,
        text: `Workspace event ${event.kind}.\n\nResource: ${event.aggregateId}\n${deepLink}\n`,
      };
  }
}

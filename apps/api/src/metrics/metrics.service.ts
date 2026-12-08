import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * Prometheus registry for the API process: default Node/process metrics plus
 * HTTP request counters/histograms (populated by MetricsInterceptor) and a
 * couple of database gauges refreshed on each scrape.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly httpRequestsTotal: Counter<'method' | 'route' | 'status'>;
  readonly httpRequestDuration: Histogram<'method' | 'route' | 'status'>;
  readonly outboxUnpublished: Gauge<string>;
  readonly outboxOldestAgeSeconds: Gauge<string>;

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'assetnest_' });
    this.httpRequestsTotal = new Counter({
      name: 'assetnest_http_requests_total',
      help: 'Total HTTP requests by method, route template and status',
      labelNames: ['method', 'route', 'status'],
      registers: [this.registry],
    });
    this.httpRequestDuration = new Histogram({
      name: 'assetnest_http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });
    this.outboxUnpublished = new Gauge({
      name: 'assetnest_outbox_unpublished',
      help: 'Transactional outbox events not yet published to the queue',
      registers: [this.registry],
    });
    this.outboxOldestAgeSeconds = new Gauge({
      name: 'assetnest_outbox_oldest_unpublished_age_seconds',
      help: 'Age in seconds of the oldest unpublished outbox event (0 when drained)',
      registers: [this.registry],
    });
  }

  async render(): Promise<{ contentType: string; body: string }> {
    return { contentType: this.registry.contentType, body: await this.registry.metrics() };
  }
}

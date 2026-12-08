import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AppConfig } from '@assetnest/config';
import type { Request, Response } from 'express';
import { APP_CONFIG } from '../common/tokens.js';
import { sha256Hex } from '../common/crypto.js';
import { RATE_LIMIT_STORE, type RateLimitStore } from './rate-limit.js';
import { THROTTLE_KEY, type ThrottleOptions } from './throttle.decorator.js';

/**
 * Fixed-window throttling for endpoints declaring @Throttle(...). Runs for
 * @Public routes too (unlike the session/CSRF guards). Fails open if the
 * store is unavailable — a Redis outage must not lock everyone out of auth;
 * the account lockout remains as the backstop.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.config.RATE_LIMIT_ENABLED) return true;
    const options = this.reflector.getAllAndOverride<ThrottleOptions>(THROTTLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!options) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<Request & { body?: unknown }>();
    const handlerName = context.getHandler().name;
    const ip = request.ip ?? 'unknown';
    let emailPart = '';
    if (options.keyBy === 'ipEmail') {
      const body = request.body as { email?: unknown } | undefined;
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      // Hash the email so buckets never store raw addresses.
      emailPart = email ? `:${sha256Hex(email).slice(0, 16)}` : ':anonymous';
    }
    const key = `${handlerName}:${ip}${emailPart}`;

    try {
      const { count, retryAfterSec } = await this.store.increment(key, options.windowSec);
      if (count > options.limit) {
        const response = http.getResponse<Response>();
        response.setHeader('Retry-After', String(retryAfterSec));
        throw new HttpException(
          { message: 'Too many requests. Please wait and try again.', code: 'RATE_LIMITED' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Fail open: store unreachable (e.g. Redis down) — log nothing sensitive.
      return true;
    }
    return true;
  }
}

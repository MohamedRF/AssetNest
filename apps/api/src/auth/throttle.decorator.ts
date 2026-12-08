import { SetMetadata } from '@nestjs/common';

export const THROTTLE_KEY = 'assetnest:throttle';

export interface ThrottleOptions {
  /** Max requests allowed per key inside one window. */
  limit: number;
  /** Window length in seconds. */
  windowSec: number;
  /** How the bucket key is composed: by IP, or IP + normalized email. */
  keyBy: 'ip' | 'ipEmail';
}

/** Declare a fixed-window rate limit for a public/auth-sensitive endpoint. */
export const Throttle = (options: ThrottleOptions) => SetMetadata(THROTTLE_KEY, options);

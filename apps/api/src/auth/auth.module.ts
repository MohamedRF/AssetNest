import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { AppConfig } from '@assetnest/config';
import { APP_CONFIG } from '../common/tokens.js';
import { AuthService } from './auth.service.js';
import { AuthController } from './auth.controller.js';
import { OidcController } from './oidc.controller.js';
import { OidcService } from './oidc.service.js';
import { SessionGuard } from './session-auth.guard.js';
import { CsrfGuard } from './csrf.guard.js';
import { WorkspaceGuard } from './workspace.guard.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import { createRateLimitStore, RATE_LIMIT_STORE } from './rate-limit.js';
import { createPasswordResetMailer, PASSWORD_RESET_MAILER } from './password-reset-mailer.js';

/**
 * Global guards (order matters): SessionGuard → RateLimitGuard → CsrfGuard →
 * WorkspaceGuard. SessionGuard authenticates; RateLimitGuard throttles
 * endpoints declaring @Throttle (including @Public ones); CsrfGuard validates
 * mutating session requests; WorkspaceGuard resolves :workspaceId membership
 * + @RequirePermissions.
 */
@Module({
  controllers: [AuthController, OidcController],
  providers: [
    AuthService,
    OidcService,
    {
      provide: PASSWORD_RESET_MAILER,
      useFactory: (config: AppConfig) => createPasswordResetMailer(config),
      inject: [APP_CONFIG],
    },
    {
      provide: RATE_LIMIT_STORE,
      useFactory: (config: AppConfig) => createRateLimitStore(config),
      inject: [APP_CONFIG],
    },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: WorkspaceGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}

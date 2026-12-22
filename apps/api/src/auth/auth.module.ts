import { Global, Module } from '@nestjs/common';
import { GithubModule } from '../github/github.module';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';
import { DRIZZLE } from '../db/db.constants';
import type { DrizzleDB } from '../db/db.types';
import { MembersModule } from '../members/members.module';
import { UsersModule } from '../users/users.module';
import { AuthService } from './services/auth.service';
import { AuthGithubService } from './services/auth-github.service';
import { AuthController } from './controllers/auth.controller';
import { AuthGithubController } from './controllers/auth-github.controller';
import { IdentityRecoveryController } from './controllers/identity-recovery.controller';
import { TokenService } from './services/token.service';
import { RealFirebaseAdminService } from './services/firebase-admin.service';
import { FakeFirebaseAdminService } from './services/firebase-admin.fake';
import { FIREBASE_ADMIN } from './services/firebase-admin.interface';
import { RefreshTokenRepository } from './repositories/refresh-token.repository';
import { RegistrationEmailQueueService } from './services/registration-email-queue.service';
import { RegistrationEmailDeliveryService } from './services/registration-email-delivery.service';
import {
  registrationWorkerSettingsFromEnv,
  RegistrationEmailWorkerService,
} from './services/registration-email-worker.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { GoogleIdTokenVerifier } from './services/google-id-token-verifier.service';

/**
 * Global auth wiring.
 *
 * `@Global()` so that `JwtAuthGuard` (bound via `APP_GUARD`) can resolve
 * `TokenService` from any module without each feature module having to
 * re-import `AuthModule`.
 *
 * `FIREBASE_ADMIN` is bound conditionally:
 *  - `NODE_ENV=test` → `FakeFirebaseAdminService` (no creds, deterministic
 *    tokens of the form `test:<uid>:<email>[:<name>]`)
 *  - otherwise       → real `firebase-admin` wrapper.
 */
@Global()
@Module({
  imports: [UsersModule, MembersModule, GithubModule],
  providers: [
    AuthService,
    AuthGithubService,
    TokenService,
    RefreshTokenRepository,
    GoogleIdTokenVerifier,
    RegistrationEmailQueueService,
    RegistrationEmailDeliveryService,
    {
      provide: RegistrationEmailWorkerService,
      inject: [DRIZZLE, RegistrationEmailDeliveryService, ConfigService],
      useFactory: (
        db: DrizzleDB,
        delivery: RegistrationEmailDeliveryService,
        config: ConfigService<Env, true>,
      ) =>
        new RegistrationEmailWorkerService(
          db,
          delivery,
          registrationWorkerSettingsFromEnv(config),
        ),
    },
    {
      provide: FIREBASE_ADMIN,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const env = config.get('NODE_ENV', { infer: true });
        if (env === 'test') {
          return new FakeFirebaseAdminService();
        }
        return new RealFirebaseAdminService(config);
      },
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  controllers: [
    AuthController,
    AuthGithubController,
    IdentityRecoveryController,
  ],
  exports: [
    TokenService,
    AuthService,
    FIREBASE_ADMIN,
    RegistrationEmailQueueService,
    RegistrationEmailWorkerService,
  ],
})
export class AuthModule {}

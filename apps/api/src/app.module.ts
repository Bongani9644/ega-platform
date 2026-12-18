import { DynamicModule, Module, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';
import { AdminController } from './admin/admin.controller';
import { AuditController } from './audit/audit.controller';
import { AuditService } from './audit/audit.service';
import { AuthGuard } from './auth/auth.guard';
import { TOKEN_VERIFIER, type TokenVerifier } from './auth/token-verifier';
import { AllExceptionsFilter } from './common/exception.filter';
import { ConfigController, HealthController } from './config/config.controller';
import { ENV, type Env } from './config/env';
import { ConsentController } from './consent/consent.controller';
import { DATABASE, type Database } from './database/database';
import { EMAIL_PORT, type EmailPort } from './notifications/email.port';
import { MeController } from './organisations/me.controller';
import { MembersController } from './organisations/members.controller';
import { OrganisationsController } from './organisations/organisations.controller';

export interface AppDependencies {
  env: Env;
  database: Database;
  tokenVerifier: TokenVerifier;
  email: EmailPort;
}

/**
 * The API is one modular monolith (ADR-01). External dependencies are passed in,
 * so main.ts wires real services and tests wire in-process ones.
 */
@Module({})
export class AppModule {
  static register(deps: AppDependencies): DynamicModule {
    const providers: Provider[] = [
      { provide: ENV, useValue: deps.env },
      { provide: DATABASE, useValue: deps.database },
      { provide: TOKEN_VERIFIER, useValue: deps.tokenVerifier },
      { provide: EMAIL_PORT, useValue: deps.email },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_PIPE, useClass: ZodValidationPipe },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
      AuditService,
    ];
    return {
      module: AppModule,
      controllers: [
        HealthController,
        ConfigController,
        MeController,
        OrganisationsController,
        MembersController,
        ConsentController,
        AdminController,
        AuditController,
      ],
      providers,
    };
  }
}

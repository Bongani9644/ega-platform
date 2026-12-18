import { DynamicModule, Module, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';
import { AdminController } from './admin/admin.controller';
import { AuditController } from './audit/audit.controller';
import { AuditService } from './audit/audit.service';
import { AuthGuard } from './auth/auth.guard';
import { RATE_COUNTER, RateCounter, RateLimitGuard } from './common/rate-limit';
import { PrivacyController } from './privacy/privacy.controller';
import { TOKEN_VERIFIER, type TokenVerifier } from './auth/token-verifier';
import { AllExceptionsFilter } from './common/exception.filter';
import { ConfigController, HealthController } from './config/config.controller';
import { ENV, type Env } from './config/env';
import { ConsentController } from './consent/consent.controller';
import { DATABASE, type Database } from './database/database';
import { DocumentsController } from './documents/documents.controller';
import { SCANNER_PORT, type ScannerPort } from './documents/scanner.port';
import { STORAGE_PORT, type StoragePort } from './documents/storage.port';
import { ApplicationsController } from './applications/applications.controller';
import { EMAIL_SENDER, type EmailSender } from './notifications/email.port';
import { NotificationsController } from './notifications/notifications.controller';
import { OutboxDispatcher } from './notifications/outbox.dispatcher';
import { EdifAssessmentsController } from './edif/assessments.controller';
import { EdifFrameworkController } from './edif/framework.controller';
import { JobsService } from './opportunities/jobs.service';
import { OpportunitiesController } from './opportunities/opportunities.controller';
import { ContentController } from './content/content.controller';
import { ResearchController } from './content/research.controller';
import { FundingController } from './support/funding.controller';
import { SupportController } from './support/support.controller';
import { SuppliersController } from './suppliers/suppliers.controller';
import { ProgrammesController } from './programmes/programmes.controller';
import { PassportController } from './passport/passport.controller';
import { PassportService } from './passport/passport.service';
import { MeController } from './organisations/me.controller';
import { MembersController } from './organisations/members.controller';
import { OrganisationsController } from './organisations/organisations.controller';

export interface AppDependencies {
  env: Env;
  database: Database;
  tokenVerifier: TokenVerifier;
  email: EmailSender;
  storage: StoragePort;
  scanner: ScannerPort;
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
      { provide: EMAIL_SENDER, useValue: deps.email },
      { provide: STORAGE_PORT, useValue: deps.storage },
      { provide: SCANNER_PORT, useValue: deps.scanner },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: RATE_COUNTER, useValue: new RateCounter() },
      { provide: APP_GUARD, useClass: RateLimitGuard },
      { provide: APP_PIPE, useClass: ZodValidationPipe },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
      AuditService,
      PassportService,
      OutboxDispatcher,
      JobsService,
    ];
    return {
      module: AppModule,
      controllers: [
        HealthController,
        ProgrammesController,
        SuppliersController,
        SupportController,
        FundingController,
        PrivacyController,
        ContentController,
        ResearchController,
        ConfigController,
        MeController,
        OrganisationsController,
        MembersController,
        ConsentController,
        AdminController,
        AuditController,
        PassportController,
        DocumentsController,
        OpportunitiesController,
        ApplicationsController,
        NotificationsController,
        EdifFrameworkController,
        EdifAssessmentsController,
      ],
      providers,
    };
  }
}

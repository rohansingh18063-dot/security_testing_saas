import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AppConfigModule } from './config/config.module';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth'; // contract path: src/auth/index.ts
import { OrgsModule } from './orgs/orgs.module';
import { ProjectsModule } from './projects/projects.module';
import { AuditsModule } from './audits/audits.module';
import { AuditEventsModule } from './audits/events/audit-events.module';
import { AuditInternalModule } from './audits/internal/audit-internal.module';
import { FindingsModule } from './findings/findings.module';
import { FindingsEngineModule } from './findings/findings-engine.module';
import { FinishHooksModule } from './audits/finish-hooks/finish-hooks.module';
import { OverviewModule } from './overview/overview.module';
import { AuditCompareModule } from './audit-compare/audit-compare.module';
import { OrgSettingsModule } from './org-settings/org-settings.module';
import { MfaModule } from './auth/mfa/mfa.module';
import { ReportsModule } from './reports/reports.module';
import { SecurityModule } from './security/security.module';
import { SecurityModulesModule } from './security-modules/security-modules.module';
import { GithubModule } from './github/github.module';
import { ArchitectureModule } from './architecture/architecture.module';
import { ApiInventoryModule } from './api-inventory/api-inventory.module';
import { SarifModule } from './sarif/sarif.module';
import { SuppressionsModule } from './suppressions/suppressions.module';
import { StorageModule } from './storage/storage.module';
import { QueueModule } from './queue/queue.module';
import { IngestModule } from './ingest/ingest.module';
import { LlmModule } from './llm/llm.module';
import { FetchHttpClient } from './llm/providers/fetch-http-client';
import { AiModule } from './ai/ai.module';
import { T2Module } from './t2/t2.module';
import { SandboxModule } from './sandbox/sandbox.module';
import { RemediationModule } from './remediation/remediation.module';
import { GithubWriteModule } from './github-write/github-write.module';
import { LiveTargetsModule } from './live-targets/live-targets.module';
import { LiveResultsModule } from './live-results/live-results.module';
import { AdvisoryModule } from './advisory/advisory.module';
import { ReadinessModule } from './readiness/readiness.module';
import { ReportsPdfModule } from './reports-pdf/reports-pdf.module';
import { SsoModule } from './sso/sso.module';
import { LoginGateModule } from './sso/login-gate.module';
import { RbacModule } from './rbac/rbac.module';
import { SsoAdminModule } from './sso/sso-admin.module';
import { CryptoKeysModule } from './crypto-keys/crypto-keys.module';
import { ResidencyModule } from './residency/residency.module';
import { BillingModule } from './billing/billing.module';
import { NotificationsModule } from './notifications/notifications.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { ComplianceModule } from './compliance/compliance.module';
import { AccuracyModule } from './accuracy/accuracy.module';
import { SupportAccessModule } from './support-access/support-access.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { requestIdMiddleware } from './common/request-id.middleware';

@Module({
  imports: [
    AppConfigModule,
    DbModule,
    StorageModule,
    QueueModule,
    IngestModule,
    HealthModule,
    // Global registry for audit finish hooks: must be imported once, before the modules that register hooks.
    FinishHooksModule,
    AuthModule,
    MfaModule,
    OrgsModule,
    ProjectsModule,
    // Phase 2 GitHub App: install flow, browse, sync, webhook, worker routes. Its static paths (projects/from-github,
    // github/*) cannot be shadowed by ProjectsController (GET projects/:id has no POST twin; :id/uploads differs in segments).
    GithubModule,
    AuditsModule,
    AuditEventsModule,
    AuditInternalModule,
    FindingsModule, // empty skeleton, kept for compatibility
    FindingsEngineModule, // findings promotion hook (order 10) + /findings routes (export.csv declared before :id)
    OverviewModule, // checks + scores hook (order 20); /overview, /audits/:id/coverage|scores, /projects/:id/overview
    AuditCompareModule, // /audit-compare (a single static segment, no overlap with /audits/:id)
    ReportsModule,
    OrgSettingsModule,
    // Route-order note: no two controllers declare overlapping paths (every parameterised route has a
    // different segment count or a distinct literal suffix, and the SecurityModule / SecurityModulesModule
    // paths under security/ are all static), so import order does not affect routing.
    SecurityModule,
    SecurityModulesModule,
    // Phase 2. Route-order note: every new path is static or has a literal suffix (audits/:id/architecture|quality|sarif,
    // security/api-inventory|database|standards, projects/:id/snapshot-diff, suppressions, findings-baseline), so the
    // import order does not change routing.
    ArchitectureModule, // modules 09/10: GET audits/:id/architecture|quality, POST internal/audits/:id/architecture|quality
    ApiInventoryModule, // modules 03/04: GET security/api-inventory|database, POST internal/audits/:id/api-inventory|db-schema
    SarifModule, // GET audits/:id/sarif
    // MUST stay after FinishHooksModule and FindingsEngineModule: registers the 'apply-suppressions' finish hook (order 15)
    // on the global registry and reuses FindingsService.
    SuppressionsModule,

    // ---- Phases 3-7 (INTEGRATION-PLAN 1.5 order). Every risky feature is OFF unless its FEATURE_* flag is the exact string
    // 'true'; with all flags unset the modules below only answer 'off' (503 / 404 / disabled DTOs) or do nothing.
    // Route-order note: every new controller uses a distinct static first segment or a literal suffix (see
    // docs/test-run/phase37-wire-api-core.md for the full collision table); import order does not change routing.
    // Global. Plain register(): the HTTP client refuses every call ('not_wired') and BYOK fails closed. Provide httpClient
    // and keyResolver here ONLY when AI is to be enabled (gate G3).
    LlmModule.register({ httpClient: FetchHttpClient }), // real egress-allowlisted client; unused while FEATURE_AI_ENABLED is off
    AiModule, // ai-triage finish hook (order 30), /findings/:id/ai, /audits/:id/ai*, internal/ai/audits/:id/* (scope 'ai')
    T2Module, // modules 02, 11, 19, 20, 12: GET security/t2/:moduleId
    SandboxModule, // Mode B (gate G4): exports SandboxGateService. Routes answer 'off' while FEATURE_MODE_B_ENABLED is not 'true'
    // RemediationModule binds MODE_B_GATE over SandboxGateService.isAllowed (fails closed: flag, G4 report, opt-in, acknowledgement) and
    // VERIFY_FIX_QUEUE over its own BullMQ producer; verified end to end in scripts/e2e-smoke-phase37.mjs group d (re-scan, no tests => not 'verified').
    RemediationModule,
    GithubWriteModule, // PR delivery: every mutating path checks FEATURE_REMEDIATION_WRITE_ENABLED (default off)
    LiveTargetsModule, // gate G5: create/verify answer 503 live_scan_disabled while FEATURE_LIVE_SCAN_ENABLED is off
    LiveResultsModule,
    AdvisoryModule, // modules 14, 17, 18, 21 (advisory: never 'pass' without evidence) + finish hook order 19
    ReadinessModule, // finish hook order 25; never 'ready' with a failed or unassessed mandatory check
    ReportsPdfModule, // after ReportsModule: POST reports/pdf (static before reports/:id)
    // SsoModule -> RbacModule -> SsoAdminModule (no cycle: Rbac imports Sso, SsoAdmin imports both).
    LoginGateModule, // global: provides LOGIN_GATE to AuthService.login
    SsoModule,
    RbacModule,
    SsoAdminModule,
    CryptoKeysModule.register({}), // global; default KMS client fails closed. Dev/test use a public FAKE key (see .env.example)
    ResidencyModule,
    BillingModule, // billing off by default: provider routes 404, DTOs say billingEnabled:false. Finish hook order 40
    NotificationsModule, // finish hook order 50; delivery loop only reaches destinations that exist
    MonitoringModule, // scheduler + rescan worker only when MONITORING_ENABLED=true
    ComplianceModule, // /public/status, /methodology data, staff routes (STAFF_API_TOKENS empty = refuse)
    AccuracyModule, // GET /accuracy/summary (session), POST /staff/accuracy/runs (staff token)
    SupportAccessModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Request id first, so every later log line and error body can carry it.
    consumer.apply(requestIdMiddleware).forRoutes('*');
  }
}

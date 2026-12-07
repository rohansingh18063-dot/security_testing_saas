// Overview, coverage and score wire types (contract 4, Doc 09 section 4.1). Types only.

import type { AuditSummaryDto } from './audit-api.js';
import type { ScoreSummary } from './scores.js';

export type ScoreSummaryDto = ScoreSummary & { auditId: string; createdAt: string };

export interface OverviewResponse {
  tiles: {
    projects: number;
    openCritical: number;
    openHigh: number;
    verifiedResolved30d: number;
    auditsRunning: number;
  };
  latestScores: ScoreSummaryDto | null;
  riskDistribution: { severity: string; confirmed: number; likely: number; potential: number }[];
  trend: { auditId: string; commit: string; at: string; open: number }[];
  coverageHealth: {
    auditsTotal: number;
    auditsPartial: number;
    partialPct: number;
    topReasons: { reasonCode: string; reason: string; count: number }[];
  };
  recentAudits: AuditSummaryDto[];
  moduleMatrix: { projectId: string; projectName: string; cells: { moduleId: string; outcome: string }[] }[];
  attention: { kind: string; text: string; href: string }[];
}

export interface CoverageResponse {
  auditId: string;
  modules: {
    moduleId: string;
    name: string;
    coverage: number;
    checks: {
      checkId: string;
      name: string;
      outcome: string;
      reasonCode: string | null;
      reason: string | null;
      mandatory: boolean;
    }[];
  }[];
  overallCoverage: number;
  partial: boolean;
}

export interface ProjectOverviewDto {
  projectId: string;
  latestAuditId: string | null;
  scores: ScoreSummaryDto | null;
  openBySeverity: Record<string, number>;
  sparkline: { at: string; open: number }[];
}

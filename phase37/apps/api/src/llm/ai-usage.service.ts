import { BadRequestException, Injectable } from '@nestjs/common';
import type { AiUsageDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { AiSettingsService } from './ai-settings.service';
import { LlmMeteringService, monthWindow, parseMonth } from './llm-metering.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read model for GET /v1/org/ai-usage. Query values are validated here; nothing from the query reaches SQL unbound. */
@Injectable()
export class AiUsageService {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly metering: LlmMeteringService,
  ) {}

  async usage(user: AuthUser, query: Record<string, unknown>): Promise<AiUsageDto> {
    const monthRaw = typeof query.month === 'string' ? query.month : undefined;
    const month = monthRaw === undefined ? new Date() : parseMonth(monthRaw);
    if (!month) throw new BadRequestException('Invalid request: month: expected YYYY-MM');
    const auditRaw = typeof query.auditId === 'string' ? query.auditId : undefined;
    if (auditRaw !== undefined && !UUID_RE.test(auditRaw)) throw new BadRequestException('Invalid request: auditId: expected a UUID');
    // Refuse a month in the far future / past that cannot hold data (keeps the query window sane).
    const { start } = monthWindow(month);
    if (start.getTime() > Date.now() + 40 * 86_400_000) throw new BadRequestException('Invalid request: month: in the future');

    const state = await this.settings.loadGatewayState(user.orgId);
    return this.metering.usageReport({ orgId: user.orgId, userId: user.userId }, month, state.budgets, auditRaw ?? null);
  }
}

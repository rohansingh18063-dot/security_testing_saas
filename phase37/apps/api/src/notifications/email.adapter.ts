import { Injectable } from '@nestjs/common';
import type { WebhookPayload } from '@audit/shared';

/**
 * Email port. No provider is chosen yet (open question in the integration note), so the default adapter does not
 * send anything and says so: a delivery to an email destination is recorded as 'skipped / not_configured', never as
 * 'delivered'. Plain text only (no HTML), so there is nothing to inject into.
 */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}
export type EmailSendResult = 'sent' | 'not_configured';

export interface EmailAdapter {
  send(msg: EmailMessage): Promise<EmailSendResult>;
}
export const EMAIL_ADAPTER = Symbol('EMAIL_ADAPTER');

@Injectable()
export class DisabledEmailAdapter implements EmailAdapter {
  async send(): Promise<EmailSendResult> {
    return 'not_configured';
  }
}

const TITLES: Record<WebhookPayload['kind'], string> = {
  'audit.finished': 'An audit finished',
  'regression.detected': 'A problem you had fixed came back',
  'finding.critical_new': 'A new critical finding was reported',
  'test.ping': 'Test notification',
};

/** Plain-language body built only from the allow-listed payload. Never mentions "secure" or "safe". */
export function renderEmail(to: string, p: WebhookPayload): EmailMessage {
  const lines: string[] = [TITLES[p.kind], ''];
  if (p.auditStatus) lines.push(`Audit result: ${p.auditStatus.replace(/_/g, ' ')}.`);
  if (p.trigger) lines.push(p.trigger === 'monitoring' ? 'This was a scheduled re-scan.' : 'This audit was started by a person.');
  if (p.newFindings) {
    const n = p.newFindings;
    lines.push(`New since the previous audit: ${n.critical} critical, ${n.high} high, ${n.medium} medium, ${n.low} low, ${n.info} info.`);
  } else if (p.kind !== 'test.ping') {
    lines.push('There was no earlier audit to compare with, so we cannot say what is new.');
  }
  if (p.regressedCount > 0) lines.push(`${p.regressedCount} finding(s) you had marked as fixed were found again.`);
  lines.push('A finding list only covers what was assessed; anything not assessed is not shown as passed.');
  if (p.url) lines.push('', `Open the audit: ${p.url}`);
  return { to, subject: `[Audit] ${TITLES[p.kind]}`, text: lines.join('\n') };
}

import { describe, expect, it } from 'vitest';
import {
  APPSEC_CHECK_ID,
  APPSEC_MODULE_ID,
  INFRA_CHECK_ID,
  INFRA_MODULE_ID,
  INFRA_RESOURCE_KINDS,
  SecurityModuleQuerySchema,
} from './security-modules-api.js';

describe('security-modules-api', () => {
  it('exposes the fixed module and check ids', () => {
    expect(APPSEC_MODULE_ID).toBe('01');
    expect(INFRA_MODULE_ID).toBe('13');
    expect(APPSEC_CHECK_ID).toBe('appsec_static_rules');
    expect(INFRA_CHECK_ID).toBe('infra_misconfig');
  });

  it('lists the infrastructure kinds with a catch-all', () => {
    expect(INFRA_RESOURCE_KINDS).toContain('Dockerfile');
    expect(INFRA_RESOURCE_KINDS).toContain('Other');
  });

  it('query accepts no projectId or a uuid, rejects anything else', () => {
    expect(SecurityModuleQuerySchema.safeParse({}).success).toBe(true);
    expect(SecurityModuleQuerySchema.safeParse({ projectId: '33333333-3333-4333-8333-333333333333' }).success).toBe(true);
    expect(SecurityModuleQuerySchema.safeParse({ projectId: 'nope' }).success).toBe(false);
    expect(SecurityModuleQuerySchema.safeParse({ extra: 1 }).success).toBe(false);
  });
});

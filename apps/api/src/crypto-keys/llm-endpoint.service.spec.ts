import { BadRequestException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import type { DbService } from '../db/db.service';
import type { DnsPort } from '../live-targets/target-validator';
import type { ByokSecretsService } from './byok-secrets.service';
import { LlmEndpointService } from './llm-endpoint.service';
import { ORG_A, USER_1 } from './testing/fixtures';

type Row = { name: string; base_url: string; model: string; api_key_ref: string | null; status: string; network_policy: string; validated_at: Date };

function setup(answers: { current: string[] }, keyExists = true) {
  const rows: Row[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT INTO org_llm_endpoints')) {
      const [, name, base_url, model, api_key_ref, network_policy] = params as string[];
      const r: Row = { name: name!, base_url: base_url!, model: model!, api_key_ref: api_key_ref ?? null, status: 'active', network_policy: network_policy!, validated_at: new Date() };
      rows.splice(0, rows.length, r);
      return { rows: [r] };
    }
    if (sql.startsWith('INSERT INTO audit_log')) return { rows: [] };
    if (sql.includes('FROM org_llm_endpoints')) return { rows: rows.filter((r) => r.status === 'active') };
    throw new Error('unexpected SQL');
  };
  const db = { withTenant: async (_c: unknown, fn: (c: { query: typeof query }) => unknown) => fn({ query }) } as unknown as DbService;
  const dns: DnsPort = {
    resolveAddresses: async () => answers.current.map((address) => ({ address, family: 4 as const })),
    resolveTxt: async () => [],
  };
  const byok = { exists: async () => keyExists } as unknown as ByokSecretsService;
  const svc = new LlmEndpointService(db, byok, { allowlist: [], allowHttpForAllowlisted: false }, dns);
  return { svc, rows };
}
const owner: AuthUser = { userId: USER_1, orgId: ORG_A, role: 'owner', sessionId: 's1' };
const body = { name: 'my-vllm', baseUrl: 'https://llm.acme-models.com:8000/v1', model: 'placeholder-model' };

describe('LlmEndpointService', () => {
  it('saves a validated endpoint with network policy "public"', async () => {
    const { svc } = setup({ current: ['8.8.8.8'] });
    expect(await svc.set(owner, body)).toMatchObject({ name: 'my-vllm', networkPolicy: 'public', status: 'active' });
  });

  it('refuses an internal address with a fixed reason code and does not echo the URL', async () => {
    const { svc } = setup({ current: ['10.0.0.8'] });
    try {
      await svc.set(owner, body);
      throw new Error('should be refused');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as Error).message).toBe('Endpoint address refused: private_address');
      expect((e as Error).message).not.toContain('acme-models');
    }
  });

  it('refuses an apiKeyRef that does not point at an active stored key', async () => {
    const { svc } = setup({ current: ['8.8.8.8'] }, false);
    await expect(svc.set(owner, { ...body, apiKeyRef: 'ref:acme/missing' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a raw key in apiKeyRef is rejected by the schema', async () => {
    const { svc } = setup({ current: ['8.8.8.8'] });
    await expect(svc.set(owner, { ...body, apiKeyRef: 'sk-FAKE-raw-key-0000000' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('DNS REBINDING: an endpoint that was public when saved is refused at use time once it resolves privately', async () => {
    const answers = { current: ['8.8.8.8'] };
    const { svc } = setup(answers);
    await svc.set(owner, body);
    const ok = await svc.resolveForUse(ORG_A, 'my-vllm');
    expect(ok).toMatchObject({ host: 'llm.acme-models.com', port: 8000, pinnedAddresses: [{ address: '8.8.8.8', family: 4 }], apiKeyRef: null });

    answers.current = ['169.254.169.254']; // the attacker flips the record after validation
    await expect(svc.resolveForUse(ORG_A, 'my-vllm')).rejects.toThrow('endpoint_refused:metadata_address');
  });

  it('returns null for an unknown or disabled endpoint', async () => {
    const { svc } = setup({ current: ['8.8.8.8'] });
    expect(await svc.resolveForUse(ORG_A, 'nope')).toBeNull();
  });
});

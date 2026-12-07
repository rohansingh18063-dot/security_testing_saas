import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PostIncidentRequestSchema } from '@audit/shared';
import { StatusService, worstState } from './status.service';

/** Scripted fake DbService: records every query; `handlers` answer by SQL substring. */
function makeDb(handlers: Record<string, (params: unknown[]) => { rows: unknown[] }>) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    for (const [needle, fn] of Object.entries(handlers)) if (sql.includes(needle)) return fn(params);
    return { rows: [] };
  });
  return { db: { withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn({ query })) }, calls };
}

describe('worstState', () => {
  it('is operational with no open incident, otherwise the worst impact', () => {
    expect(worstState([])).toBe('operational');
    expect(worstState(['degraded', 'major_outage', 'maintenance'])).toBe('major_outage');
    expect(worstState(['maintenance'])).toBe('maintenance');
  });
});

describe('StatusService', () => {
  it('public snapshot: component state derives from OPEN incidents only; resolved ones are history', async () => {
    const started = new Date('2026-11-30T10:00:00Z');
    const { db } = makeDb({
      'FROM status_components': () => ({ rows: [{ key: 'api', name: 'API', description: 'd' }, { key: 'web_app', name: 'Web', description: 'd' }] }),
      'FROM status_incidents': () => ({
        rows: [
          { id: 'i1', title: 'API slow', impact: 'degraded', status: 'monitoring', component_keys: ['api'], started_at: started, resolved_at: null },
          { id: 'i2', title: 'Web down', impact: 'major_outage', status: 'resolved', component_keys: ['web_app'], started_at: started, resolved_at: started },
        ],
      }),
      'FROM status_incident_updates': () => ({ rows: [{ incident_id: 'i1', status: 'monitoring', body: 'watching', posted_at: started }] }),
    });
    const svc = new StatusService(db as never);
    const s = await svc.getPublicStatus(new Date('2026-12-01T00:00:00Z'));
    expect(s.components.find((c) => c.key === 'api')!.state).toBe('degraded');
    expect(s.components.find((c) => c.key === 'web_app')!.state).toBe('operational');
    expect(s.openIncidents.map((i) => i.id)).toEqual(['i1']);
    expect(s.recentIncidents.map((i) => i.id)).toEqual(['i2']);
    expect(JSON.stringify(s)).not.toMatch(/org_id|email|created_by/);
  });

  it('caches the public snapshot briefly', async () => {
    const { db, calls } = makeDb({ 'FROM status_components': () => ({ rows: [] }) });
    const svc = new StatusService(db as never);
    const t = new Date('2026-12-01T00:00:00Z');
    await svc.getPublicStatus(t);
    await svc.getPublicStatus(new Date(t.getTime() + 5_000));
    expect(calls.filter((c) => c.sql.includes('FROM status_components'))).toHaveLength(1);
  });

  it('postIncident rejects an unknown component key', async () => {
    const { db } = makeDb({ 'FROM status_components': () => ({ rows: [] }) });
    const svc = new StatusService(db as never);
    await expect(
      svc.postIncident('alice', { title: 'x y z', impact: 'degraded', componentKeys: ['nope'], status: 'investigating', body: 'b' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('postUpdate: 404 for unknown, 409 for resolved (cannot reopen), bound parameters only', async () => {
    const none = new StatusService(makeDb({}).db as never);
    await expect(none.postUpdate('alice', 'i1', { status: 'monitoring', body: 'b' })).rejects.toBeInstanceOf(NotFoundException);

    const m = makeDb({ 'SELECT status FROM status_incidents': () => ({ rows: [{ status: 'resolved' }] }) });
    await expect(new StatusService(m.db as never).postUpdate('alice', 'i1', { status: 'monitoring', body: 'b' })).rejects.toBeInstanceOf(ConflictException);
    // Submitted values never appear in SQL text (they travel as bound parameters).
    expect(m.calls.every((c) => !c.sql.includes('monitoring') || c.sql.includes('$'))).toBe(true);
  });
});

describe('status request schema', () => {
  const base = { title: 'Reports delayed', impact: 'degraded', componentKeys: ['reports'], body: 'We are looking into it.' };
  it('accepts a normal post and defaults status to investigating', () => {
    expect(PostIncidentRequestSchema.parse(base).status).toBe('investigating');
  });
  it('refuses a credential-shaped body and unknown fields', () => {
    expect(PostIncidentRequestSchema.safeParse({ ...base, body: 'token: fake-secret-value-12345' }).success).toBe(false);
    expect(PostIncidentRequestSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
  it('cannot open an incident as already resolved', () => {
    expect(PostIncidentRequestSchema.safeParse({ ...base, status: 'resolved' }).success).toBe(false);
  });
});

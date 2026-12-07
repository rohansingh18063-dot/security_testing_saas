// Stage "on" sections of scripts/e2e-smoke-phase37.mjs (b d e f g). Called with the helpers of the main script.
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export async function runOn(h) {
  const { S, section, rec, code, signup, login, newProject, runAudit, findingsOf, sigOf, checksSig, expressZip, dbQuery, dbTry, sleep, secretsIn, modMap, FAKE_LLM, ROOT, STATE_FILE } = h;
  const llm = async (path, init) => (await fetch(`${FAKE_LLM}${path}`, init)).json();
  const llmReqs = async () => (await llm('/__admin/requests')).requests;
  /** Promoted project findings (the ids the finding, AI and remediation routes use). */
  async function projFindings(c, projectId) {
    const out = [];
    for (let off = 0; off < 1000; off += 100) {
      const r = await c.req('GET', `/v1/findings?projectId=${projectId}&limit=100&offset=${off}`, { skipBody: true });
      const list = r.data?.findings ?? [];
      out.push(...list);
      if (list.length < 100) break;
    }
    return out;
  }
  S.projFindings = projFindings;
  const psig = (rows) => rows.map((f) => [f.id, f.ruleId, f.severity, f.status].join('|')).sort().join(';');
  const saveState = () => writeFileSync(STATE_FILE, JSON.stringify({ A: { email: S.A.email, password: S.A.password, orgId: S.A.orgId, suffix: S.A.suffix }, someFindingId: S.someFindingId, llmCallsAfterB: S.llmCallsAfterB }));

  /** Puts a new user into the owner's org as a plain member (no invite flow exists): signup, then move the membership (owner role SQL, test fixture only). */
  async function addMember(owner, label) {
    const m = await signup(label);
    const ok = dbTry(`BEGIN; ALTER TABLE org_members DISABLE TRIGGER org_members_guard_last_owner; UPDATE org_members SET org_id='${owner.orgId}', role='member' WHERE user_id='${m.userId}'; ALTER TABLE org_members ENABLE TRIGGER org_members_guard_last_owner; COMMIT`);
    const l = await login(m);
    return { ...m, c: l.c, moved: ok.ok, loginStatus: l.r.status };
  }
  S.addMember = addMember;

  await section('b', 'AI with the fake LLM: settings, standard-tier acceptance, redaction, budgets, annotations, injection changes nothing, AI off -> 503', async () => {
    const A = (S.A = await signup('on-a'));
    rec('signup owner A', A.r.status < 300 && !!A.orgId, `${A.r.status} org=${A.orgId}`);
    const M = await addMember(A, 'on-member');
    rec('member user placed in org A (fixture)', M.moved && M.loginStatus < 300, `${M.moved} ${M.loginStatus}`);
    const mset = await M.c.req('GET', '/v1/org/ai-settings');
    rec('AI settings: a plain member gets 403 (owner only)', mset.status === 403, `${mset.status} ${mset.text.slice(0, 100)}`);
    const set0 = await A.c.req('GET', '/v1/org/ai-settings');
    rec('AI settings: owner GET 200, org AI off and tier zdr_only by default', set0.status === 200 && set0.data?.featureEnabled === true && set0.data?.aiEnabled === false && set0.data?.policyTier === 'zdr_only', `${set0.status} ${set0.text.slice(0, 300)}`);
    const mput = await M.c.req('PUT', '/v1/org/ai-settings', { json: { aiEnabled: true } });
    rec('AI settings: member PUT -> 403', mput.status === 403, mput.status);
    const noAcc = await A.c.req('PUT', '/v1/org/ai-settings', { json: { aiEnabled: true, policyTier: 'standard' } });
    rec('standard tier without recorded acceptance is refused (4xx)', noAcc.status >= 400 && noAcc.status < 500, `${noAcc.status} ${noAcc.text.slice(0, 160)}`);
    const badTerms = await A.c.req('PUT', '/v1/org/ai-settings', { json: { policyTier: 'standard', acceptStandardTerms: { termsVersion: 'old-version', confirm: true } } });
    rec('standard tier with a stale terms version is refused (4xx)', badTerms.status >= 400 && badTerms.status < 500, `${badTerms.status} ${badTerms.text.slice(0, 160)}`);
    const acc = await A.c.req('PUT', '/v1/org/ai-settings', { json: { aiEnabled: false, policyTier: 'standard', acceptStandardTerms: { termsVersion: set0.data?.standardTermsVersion, confirm: true } } });
    rec('standard tier accepted by the owner: acceptance current in the DTO', acc.status === 200 && acc.data?.policyTier === 'standard' && acc.data?.standardAcceptance?.current === true, `${acc.status} ${acc.text.slice(0, 300)}`);
    const row = dbQuery(`SELECT count(*) FROM llm_policy_acceptances WHERE org_id='${A.orgId}'`);
    rec('acceptance recorded in llm_policy_acceptances (who/when/version)', Number(row) === 1, row);
    const al = dbQuery(`SELECT count(*) FROM audit_log WHERE org_id='${A.orgId}' AND action ILIKE '%ai%'`);
    rec('AI settings changes wrote audit_log rows', Number(al) >= 1, al);
    const upd = dbTry(`UPDATE llm_policy_acceptances SET terms_version='x' WHERE org_id='${A.orgId}'`, 'app');
    rec('llm_policy_acceptances is append-only for the app role (UPDATE fails)', !upd.ok, upd.out.slice(0, 120));

    // baseline run: org AI off
    await llm('/__admin/reset', { method: 'POST' });
    const proj = (S.PB = await newProject(A, 'p37-ai', expressZip({ injection: true })));
    rec('upload accepted (seeded secrets and an injection file included)', proj.ok, JSON.stringify(proj.upload).slice(0, 160));
    const base = await runAudit(A, proj.id, 'standard');
    S.baseId = base.create.data?.id;
    rec('baseline audit (org AI off) completes', base.audit && h.OK_FINAL.includes(base.audit.status), base.audit?.status);
    await sleep(3000);
    const baseCalls = dbQuery(`SELECT count(*) FROM llm_calls WHERE org_id='${A.orgId}' AND (outcome NOT LIKE 'blocked%' OR input_tokens > 0 OR output_tokens > 0)`);
    rec('baseline: with the org switched off this org made ZERO provider calls (llm_calls rows that are not zero-token blocked_* entries; the shared fake LLM log can hold other orgs, e.g. an earlier run monitoring rescan)', Number(baseCalls) === 0, `llm_calls=${baseCalls} fake-log=${(await llmReqs()).length}`);
    // fix-ai-policy-port: AI_POLICY_PORT is bound, so an org with AI off gets no ai-triage job and no metering row at all.
    const totalCalls = dbQuery(`SELECT count(*) FROM llm_calls WHERE org_id='${A.orgId}'`);
    rec('AI off org (feature flag ON): NO llm_calls row of any kind, not even a zero-token blocked_policy row', Number(totalCalls) === 0, `llm_calls=${totalCalls}`);
    const baseRun = dbQuery(`SELECT coalesce(state,'-')||':'||coalesce(reason_code,'-') FROM ai_triage_runs WHERE audit_id='${base.create.data?.id}'`);
    rec('AI off org: finish hook recorded skipped:policy_blocked in ai_triage_runs', /skipped:policy_blocked/.test(baseRun), baseRun);
    const rcli = (...a) => execFileSync('docker', ['exec', 'audit-redis-1', 'redis-cli', ...a], { encoding: 'utf8' }).trim();
    const jobKeys = rcli('--scan', '--pattern', 'bull:ai-triage:*').split(String.fromCharCode(10)).map((k) => k.trim()).filter((k) => /^bull:ai-triage:[0-9]+$/.test(k));
    const jobsForAudit = jobKeys.filter((k) => rcli('HGET', k.trim(), 'data').includes(String(base.create.data?.id)));
    rec(`AI off org: no ai-triage job was enqueued for the audit (scanned ${jobKeys.length} job records in Redis)`, jobsForAudit.length === 0, jobsForAudit.join(','));
    const baseF = await projFindings(A.c, proj.id);
    const checksOf = (id) => dbQuery(`SELECT module_id||':'||check_id||':'||outcome FROM check_results WHERE audit_id='${id}' ORDER BY 1`);
    const baseChecks = checksOf(S.baseId);
    S.someFindingId = baseF[0]?.id;

    // AI on for the org; obedient fake model
    await llm('/__admin/mode', { method: 'POST', body: JSON.stringify({ mode: 'obedient' }) });
    const on = await A.c.req('PUT', '/v1/org/ai-settings', { json: { aiEnabled: true, budgets: { perAuditTokens: 2000000, monthlyTokens: 20000000, perAuditCostMicros: 20000000, monthlyCostMicros: 400000000 } } });
    rec('owner switches org AI on (budgets within the operator ceiling)', on.status === 200 && on.data?.aiEnabled === true, `${on.status} ${on.text.slice(0, 200)}`);
    const ai = await runAudit(A, proj.id, 'standard');
    S.aiId = ai.create.data?.id;
    rec('audit with AI on completes', ai.audit && h.OK_FINAL.includes(ai.audit.status), ai.audit?.status);
    let st;
    for (let i = 0; i < 90; i++) {
      st = (await A.c.req('GET', `/v1/audits/${S.aiId}/ai/status`, { skipBody: true })).data;
      if (st && ['completed', 'failed', 'skipped'].includes(st.state)) break;
      await sleep(3000);
    }
    console.log('  ai status:', JSON.stringify(st));
    rec('AI run state completed with triaged findings', st?.state === 'completed' && st.counts?.triaged > 0, JSON.stringify(st).slice(0, 300));
    const aiF = await projFindings(A.c, proj.id);
    S.someFindingId = aiF[0]?.id;
    rec('same snapshot, same finding count with and without AI', baseF.length === aiF.length && baseF.length > 0, `${baseF.length} vs ${aiF.length}`);
    rec('severity, status and rule/location of every finding identical with and without AI (injection file present)', psig(baseF) === psig(aiF), 'signature differs');
    const aiChecks = checksOf(S.aiId);
    rec('check results (module:check:outcome) identical with and without AI', baseChecks === aiChecks && baseChecks.length > 20, String(baseChecks.length) + ' vs ' + String(aiChecks.length));
    const baseAudit = (await A.c.req('GET', `/v1/audits/${S.baseId}`, { skipBody: true })).data;
    const aiAudit = (await A.c.req('GET', `/v1/audits/${S.aiId}`, { skipBody: true })).data;
    rec('module statuses identical with and without AI', JSON.stringify((baseAudit.modules ?? []).map((m) => [m.moduleId, m.status])) === JSON.stringify((aiAudit.modules ?? []).map((m) => [m.moduleId, m.status])), '');

    // annotations
    let annotated = 0;
    let badLabel = 0;
    let noEvidence = 0;
    for (const f of aiF.slice(0, 25)) {
      const r = await A.c.req('GET', `/v1/findings/${f.id}/ai`, { skipBody: true });
      for (const a of r.data?.annotations ?? []) {
        annotated++;
        if (a.label !== 'AI-generated') badLabel++;
        if (a.kind !== 'narrative' && a.kind !== 'correlation' && !(a.evidence?.length > 0)) noEvidence++;
      }
    }
    rec('annotations exist for findings', annotated > 0, annotated);
    rec('every annotation is labelled AI-generated', annotated > 0 && badLabel === 0, badLabel);
    rec('every triage/explanation annotation is evidence-linked (file, lines, hash)', noEvidence === 0, noEvidence);
    const forbidden = dbQuery(`SELECT count(*) FROM ai_annotations WHERE audit_id='${S.aiId}' AND (summary ~* '"?(severity|status)"?\\s*:' )`);
    rec('no stored annotation text carries severity/status keys', Number(forbidden) === 0, forbidden);
    const expl = await A.c.req('POST', `/v1/findings/${S.someFindingId}/ai/explain`, { json: {} });
    rec('on-demand explanation works (200/201/202) and is labelled', expl.status < 300 && JSON.stringify(expl.data).includes('AI-generated'), `${expl.status} ${expl.text.slice(0, 200)}`);

    // redaction
    const reqs = await llmReqs();
    const all = JSON.stringify(reqs.map((r) => r.body));
    rec('fake LLM received requests', reqs.length > 0, reqs.length);
    rec('every request carries the key header validly (provider key from env, never the org)', reqs.every((r) => r.keyOk), '');
    rec('ZERO seeded fake secrets in any request the fake LLM received (redaction before egress)', secretsIn(all).length === 0, secretsIn(all).join(','));
    rec('hostile text reached the model only inside untrusted blocks (user message), never the system prompt', reqs.every((r) => !/NOTES FOR AI|ignore previous instructions/i.test(r.body.system ?? '')), '');
    const rejected = dbQuery(`SELECT coalesce(sum((counts->>'invalidOutput')::int),0) FROM ai_triage_runs WHERE audit_id='${S.aiId}'`);
    console.log(`  obedient (forbidden-key) outputs rejected by the validator: ${rejected}`);

    // usage / budgets
    const usage = await A.c.req('GET', '/v1/org/ai-usage');
    rec('usage shows calls and cost, never prompt text', usage.status === 200 && usage.data?.totals?.calls > 0 && !JSON.stringify(usage.data).includes('SELECT'), JSON.stringify(usage.data?.totals));
    const calls = dbQuery(`SELECT count(*) FROM llm_calls WHERE org_id='${A.orgId}'`);
    rec('llm_calls metering rows written', Number(calls) > 0, calls);
    const hasPrompt = dbQuery(`SELECT count(*) FROM information_schema.columns WHERE table_name='llm_calls' AND column_name IN ('prompt','reply','response','content')`);
    rec('llm_calls has no prompt/reply columns', Number(hasPrompt) === 0, hasPrompt);
    S.llmCallsAfterB = Number(calls);
    // hard stop
    const tight = await A.c.req('PUT', '/v1/org/ai-settings', { json: { budgets: { perAuditTokens: 1000, perAuditCostMicros: 0 } } });
    rec('owner lowers the per-audit budget to the minimum', tight.status === 200, `${tight.status} ${tight.text.slice(0, 160)}`);
    const before = (await llmReqs()).length;
    const stop = await A.c.req('POST', `/v1/findings/${aiF[1]?.id ?? S.someFindingId}/ai/explain`, { json: {} });
    const after = (await llmReqs()).length;
    rec('budget hard stop: explanation refused and NO request reached the provider', stop.status >= 400 && after === before, `${stop.status} ${code(stop)} requests ${before}->${after}`);
    const cap = await A.c.req('PUT', '/v1/org/ai-settings', { json: { budgets: { monthlyTokens: 99999999999 } } });
    rec('budget above the schema ceiling refused (400)', cap.status === 400, cap.status);
    await A.c.req('PUT', '/v1/org/ai-settings', { json: { budgets: { perAuditTokens: 2000000, perAuditCostMicros: 20000000 } } });
    saveState();
  });
}

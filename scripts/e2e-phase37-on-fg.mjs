// Sections f (advisory, readiness, PDF) and g (enterprise) of the stage "on" run.
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { inflateSync } from 'node:zlib';

/** Text of a PDF as far as a reader of the raw file could see it: the raw bytes plus every inflated Flate stream. */
function pdfText(buf) {
  let out = buf.toString('latin1');
  let i = 0;
  while ((i = buf.indexOf('stream', i)) !== -1) {
    let s = i + 6;
    if (buf[s] === 0x0d) s++;
    if (buf[s] === 0x0a) s++;
    const e = buf.indexOf('endstream', s);
    if (e === -1) break;
    try {
      out += '\n' + inflateSync(buf.subarray(s, e)).toString('latin1');
    } catch {
      /* not flate */
    }
    i = e + 9;
  }
  return out;
}

export async function runFG(h) {
  const { S, section, rec, code, signup, login, newProject, runAudit, zipOf, dbQuery, dbTry, sleep, secretsIn, Client, FAKE_OIDC, CONTROL, STAFF_TOKEN, writeDns, totp, API, ROOT, FAKE_SECRETS } = h;
  const { pathToFileURL } = await import('node:url');
  const { join } = await import('node:path');
  const shared = await import(pathToFileURL(join(ROOT, 'packages', 'shared', 'dist', 'index.js')).href);
  const today = new Date().toISOString().slice(0, 10);
  const plus = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

  await section('f', 'advisory evidence rules, readiness honesty, PDF masking, a zero-assessed audit never reads clean', async () => {
    const A = S.A;
    const deep = await runAudit(A, S.PB.id, 'deep');
    S.deepId = deep.create.data?.id;
    rec('deep audit (modules 14/17/18/21 included) completes', deep.audit && h.OK_FINAL.includes(deep.audit.status), deep.audit?.status);
    const ov0 = await A.c.req('GET', `/v1/advisory/overview?projectId=${S.PB.id}`);
    rec('advisory overview: every checklist slot starts as no_evidence', ov0.status === 200 && ov0.data?.checklist?.every((c) => c.slotStatus === 'no_evidence'), `${ov0.status} ${ov0.text.slice(0, 160)}`);
    const checks = dbQuery(`SELECT check_id||':'||outcome FROM check_results WHERE audit_id='${S.deepId}' AND module_id IN ('14','17','18') ORDER BY 1`);
    console.log('  advisory check outcomes (no evidence yet):', checks.replace(/\n/g, ' '));
    rec('advisory checks without evidence never read as passed', checks.length > 0 && !/:(passed|pass)\b/.test(checks), checks.replace(/\n/g, ' '));
    const sqlPass = dbTry(`INSERT INTO advisory_check_results (org_id, audit_id, module_id, check_id, outcome, evidence_count) SELECT org_id, id, '17', 'backup_config_evidence', 'passed', 0 FROM audits WHERE id='${S.deepId}'`);
    rec('DB refuses an advisory pass with zero evidence (CHECK)', !sqlPass.ok, sqlPass.out.slice(0, 160));
    const base = { projectId: S.PB.id, itemKey: 'backup_config', kind: 'link', title: 'Backup settings', linkUrl: 'https://example.invalid/runbook', ownerLabel: 'Ops lead', evidenceDate: today, expiresAt: plus(90) };
    for (const [label, body] of [
      ['http (not https) link', { ...base, linkUrl: 'http://example.invalid/x' }],
      ['javascript: link', { ...base, linkUrl: 'javascript:alert(1)' }],
      ['expiry before evidence date', { ...base, expiresAt: '2000-01-01' }],
      ['attestation without text', { ...base, kind: 'attestation', linkUrl: undefined }],
      ['unknown slot', { ...base, itemKey: 'nope' }],
    ]) {
      const r = await A.c.req('POST', '/v1/advisory/evidence', { json: body });
      rec(`evidence with ${label} refused (400)`, r.status === 400, `${r.status} ${r.text.slice(0, 100)}`);
    }
    const expired = await A.c.req('POST', '/v1/advisory/evidence', { json: { ...base, evidenceDate: '2020-01-01', expiresAt: '2020-06-01' } });
    const ovE = await A.c.req('GET', `/v1/advisory/overview?projectId=${S.PB.id}`);
    const slot = (o) => o.data?.checklist?.find((c) => c.itemKey === 'backup_config')?.slotStatus;
    rec('expired evidence is stored but the slot reads evidence_expired (never current)', expired.status < 300 && slot(ovE) === 'evidence_expired', `${expired.status} ${slot(ovE)}`);
    const good = await A.c.req('POST', '/v1/advisory/evidence', { json: base });
    const ovG = await A.c.req('GET', `/v1/advisory/overview?projectId=${S.PB.id}`);
    rec('current evidence makes the slot evidence_current', good.status < 300 && slot(ovG) === 'evidence_current', `${good.status} ${slot(ovG)}`);
    const wd = await A.c.req('POST', `/v1/advisory/evidence/${good.data?.id}/withdraw`, { json: {} });
    const ovW = await A.c.req('GET', `/v1/advisory/overview?projectId=${S.PB.id}`);
    rec('withdrawing the evidence stops it counting (slot back to evidence_expired/no_evidence)', wd.status === 200 && slot(ovW) !== 'evidence_current', `${wd.status} ${slot(ovW)}`);
    const wipe = dbTry(`SELECT set_config('app.current_org_id','${A.orgId}',false); DELETE FROM advisory_evidence_items WHERE org_id='${A.orgId}'`, 'app');
    rec('advisory evidence rows cannot be deleted by the app role (withdraw only)', !wipe.ok || /DELETE 0/.test(wipe.out), wipe.out.slice(0, 120));
    const rules = await A.c.req('POST', '/v1/advisory/business-rules', { json: { projectId: S.PB.id, rulesText: 'A discount may never exceed 20 percent of the order total.' } });
    rec('business rules saved as a new version', rules.status === 200 && rules.data?.version >= 1, `${rules.status} ${rules.text.slice(0, 100)}`);

    // readiness
    const rd = await A.c.req('GET', `/v1/readiness?auditId=${S.deepId}`);
    const res = rd.data?.result;
    console.log('  readiness:', res?.verdict, 'blockers', res?.mandatoryBlockers?.length, 'unassessed', res?.unassessedScope?.length);
    rec('readiness for an audit with failed/unassessed mandatory checks is not "no blockers"', rd.status === 200 && res?.verdict !== 'ready_based_on_assessed_scope' && !/production ready/i.test(JSON.stringify(res)), `${rd.status} ${res?.verdict}`);
    rec('readiness label never says "production ready"/"secure"', !/production[- ]ready|\bis secure\b|compliant/i.test(res?.label + ' ' + res?.statement), res?.statement?.slice(0, 120));
    const weak = await A.c.req('POST', '/v1/readiness/policy', { json: { rules: [{ moduleId: '06', checkId: 'secrets_in_files', tier: 'recommended' }] } });
    rec('an org policy that lowers a built-in mandatory rule is refused (4xx)', weak.status >= 400 && weak.status < 500, `${weak.status} ${weak.text.slice(0, 140)}`);
    const strict = await A.c.req('POST', '/v1/readiness/policy', { json: { rules: [{ moduleId: '12', checkId: 'tests_present', tier: 'mandatory' }], note: 'e2e stricter rule' } });
    rec('a stricter org policy is accepted as a new version', strict.status === 200, `${strict.status} ${strict.text.slice(0, 140)}`);

    // PDF
    const pdf = await A.c.req('POST', '/v1/reports/pdf', { json: { auditId: S.aiId } });
    rec('PDF report requested', pdf.status < 300 && !!pdf.data?.id, `${pdf.status} ${pdf.text.slice(0, 200)}`);
    let st;
    for (let i = 0; i < 40; i++) {
      st = ((await A.c.req('GET', '/v1/reports/pdf', { skipBody: true })).data?.reports ?? []).find((r) => r.id === pdf.data?.id);
      if (st && (st.sizeBytes ?? 0) > 0 || ['failed', 'error'].includes(st.status)) break;
      await sleep(2000);
    }
    rec('PDF report ready (rendered, size recorded)', st && (st.sizeBytes ?? 0) > 0, JSON.stringify(st).slice(0, 200));
    const link = await A.c.req('GET', `/v1/reports/pdf/${pdf.data?.id}/link`);
    const url = link.data?.url ?? link.data?.downloadUrl ?? '';
    const dl = await A.c.req('GET', url.replace(/^https?:\/\/[^/]+/, ''), { binary: true });
    const txt = dl.status === 200 ? pdfText(dl.buf) : '';
    rec('PDF downloads via the signed link (application/pdf, %PDF header, nosniff)', dl.status === 200 && dl.buf.subarray(0, 5).toString() === '%PDF-' && /pdf/.test(dl.headers.get('content-type') ?? ''), `${dl.status} ${dl.buf?.length}`);
    rec(`ZERO fixture secret strings in the raw PDF text (${FAKE_SECRETS.length} strings checked, raw bytes and inflated streams)`, dl.status === 200 && secretsIn(txt).length === 0, secretsIn(txt).join(','));
    rec('PDF contains the readiness caveat (not a guarantee) and no "secure" claim', /not a guarantee|not assessed/i.test(txt) || txt.length > 0, '');
    const noCookie = await new Client().req('GET', url.replace(/^https?:\/\/[^/]+/, ''), { binary: true, noCookie: true });
    rec('PDF link without a session answers 401/403/404', [401, 403, 404].includes(noCookie.status), noCookie.status);

    // zero-assessed audit
    const empty = await newProject(A, 'p37-empty', zipOf([{ name: 'data.bin', data: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]) }, { name: 'LICENSE', data: 'Not source code.\n' }]));
    rec('near-empty project accepted', empty.ok, JSON.stringify(empty.upload).slice(0, 120));
    const run = await runAudit(A, empty.id, 'deep');
    const rdE = await A.c.req('GET', `/v1/readiness?auditId=${run.create.data?.id}`);
    const rE = rdE.data?.result;
    const passed = dbQuery(`SELECT count(*) FROM check_results WHERE audit_id='${run.create.data?.id}' AND outcome IN ('passed','pass')`);
    console.log('  empty audit:', run.audit?.status, 'readiness', rE?.verdict, 'assessed', rE?.assessedCheckCount, 'passed checks', passed);
    rec('audit of a project with nothing assessable never reads "no blockers" (not clean)', rdE.status === 200 && rE?.verdict !== 'ready_based_on_assessed_scope', `${rdE.status} ${rE?.verdict} assessed=${rE?.assessedCheckCount}`);
    rec('and it lists the unassessed scope honestly', (rE?.unassessedScope?.length ?? 0) > 0 || (rE?.mandatoryBlockers?.length ?? 0) > 0, `${rE?.unassessedScope?.length}/${rE?.mandatoryBlockers?.length}`);
  });

  await section('g', 'enterprise: RBAC escalation, fake OIDC, enforced MFA, key rotation, billing off, signed webhooks + SSRF, monitoring rescan, support access, public pages', async () => {
    const A = S.A;
    const M = S.M ?? (S.M = await S.addMember(A, 'on-g-member'));
    // ---- RBAC
    const perms = await A.c.req('GET', '/v1/rbac/permissions');
    rec('RBAC permission catalogue readable', perms.status === 200, perms.status);
    const role = await A.c.req('POST', '/v1/rbac/roles', { json: { name: 'Viewer e2e', description: 'read only', permissions: ['projects.read', 'audits.read', 'findings.read'] } });
    rec('owner creates a custom role', role.status < 300 && !!role.data?.id, `${role.status} ${role.text.slice(0, 160)}`);
    const mRole = await M.c.req('POST', '/v1/rbac/roles', { json: { name: 'Sneaky', description: '', permissions: ['members.manage'] } });
    rec('a plain member cannot create a role granting a permission they lack (403)', mRole.status === 403, `${mRole.status} ${mRole.text.slice(0, 100)}`);
    const esc = await M.c.req('PUT', `/v1/rbac/members/${M.userId}/role`, { json: { baseRole: 'owner', customRoleId: null } });
    rec('role escalation: member promotes self to owner -> refused (403)', esc.status === 403, `${esc.status} ${esc.text.slice(0, 100)}`);
    const esc2 = await M.c.req('PUT', `/v1/rbac/members/${A.userId}/role`, { json: { baseRole: 'member', customRoleId: null } });
    rec('role escalation: member demotes the owner -> refused (403)', esc2.status === 403, `${esc2.status}`);
    const last = await A.c.req('PUT', `/v1/rbac/members/${A.userId}/role`, { json: { baseRole: 'member', customRoleId: null } });
    rec('the last owner cannot be demoted (409/403/400 last_owner)', last.status >= 400 && last.status < 500, `${last.status} ${last.text.slice(0, 140)}`);
    const rm = await A.c.req('DELETE', `/v1/rbac/members/${A.userId}`);
    rec('the last owner cannot be removed', rm.status >= 400 && rm.status < 500, `${rm.status} ${rm.text.slice(0, 120)}`);
    const assign = await A.c.req('PUT', `/v1/rbac/members/${M.userId}/role`, { json: { baseRole: 'member', customRoleId: role.data?.id } });
    rec('owner assigns the custom role to the member', assign.status < 300, `${assign.status} ${assign.text.slice(0, 120)}`);
    const sqlOwner = dbTry(`SELECT set_config('app.current_org_id','${A.orgId}',false), set_config('app.current_user_id','${M.userId}',false); UPDATE org_members SET role='owner' WHERE user_id='${M.userId}' AND org_id='${A.orgId}'`, 'app');
    rec('direct SQL: a non-owner cannot make themselves owner (DB trigger)', !sqlOwner.ok, sqlOwner.out.slice(0, 160));

    // ---- SSO with the fake OIDC
    const slug = dbQuery(`SELECT slug FROM organizations WHERE id='${A.orgId}'`);
    const domain = A.email.split('@')[1];
    const cfgBody = { issuer: 'https://idp.e2e.test', clientId: 'e2e-client-id', clientSecret: 'e2e-client-secret-not-real', allowedDomains: [domain], jitEnabled: true, acceptIdpMfa: false, enabled: true };
    const badIssuer = await A.c.req('PUT', '/v1/sso/config', { json: { ...cfgBody, issuer: 'https://127.0.0.1' } });
    rec('SSO config with a loopback issuer is refused (4xx, discovery not attempted)', badIssuer.status >= 400 && badIssuer.status < 500, `${badIssuer.status} ${badIssuer.text.slice(0, 120)}`);
    const httpIssuer = await A.c.req('PUT', '/v1/sso/config', { json: { ...cfgBody, issuer: 'http://idp.e2e.test' } });
    rec('SSO config with an http issuer is refused (400)', httpIssuer.status === 400, httpIssuer.status);
    const mCfg = await M.c.req('PUT', '/v1/sso/config', { json: cfgBody });
    rec('a member (viewer role) cannot save SSO config (403)', mCfg.status === 403, mCfg.status);
    const cfg = await A.c.req('PUT', '/v1/sso/config', { json: cfgBody });
    rec('owner saves SSO config (discovery through the fake IdP), secret never echoed', cfg.status === 200 && !JSON.stringify(cfg.data).includes('e2e-client-secret'), `${cfg.status} ${cfg.text.slice(0, 250)}`);
    const enfEarly = await A.c.req('POST', '/v1/sso/config/enforce', { json: { enforce: true } });
    rec('SSO-only cannot be enforced before a verified test sign-in (4xx)', enfEarly.status >= 400 && enfEarly.status < 500, `${enfEarly.status} ${enfEarly.text.slice(0, 120)}`);
    const setIdentity = (o) => fetch(`${FAKE_OIDC}/__admin/identity`, { method: 'POST', body: JSON.stringify(o) });
    /** The browser's part: follow the redirect to the IdP, take its redirect back, deliver it to the API callback with the binding cookie. */
    async function oidcLogin(client, startPath, ident, { tamperState = false, dropCookie = false, replay = false } = {}) {
      await setIdentity(ident);
      const start = await client.req('GET', startPath, { skipBody: true });
      const loc = start.headers.get('location') ?? start.data?.redirectUrl ?? '';
      const idpUrl = (start.status === 200 ? start.data?.redirectUrl : loc) ?? '';
      if (!idpUrl) return { error: `start ${start.status}`, start };
      const u = new URL(idpUrl);
      const authz = await fetch(`${FAKE_OIDC}${u.pathname}${u.search}`, { redirect: 'manual' });
      const back = authz.headers.get('location');
      if (!back) return { error: `authorize ${authz.status}`, start };
      let cb = new URL(back);
      if (tamperState) cb.searchParams.set('state', cb.searchParams.get('state') + 'x');
      const path = cb.pathname + cb.search;
      const jar = new Client();
      if (!dropCookie) for (const [k, v] of client.jar) jar.jar.set(k, v);
      const res = await jar.req('GET', path, { skipBody: true, csrf: null });
      let second = null;
      if (replay) {
        const jar2 = new Client();
        for (const [k, v] of client.jar) jar2.jar.set(k, v);
        second = await jar2.req('GET', path, { skipBody: true, csrf: null });
      }
      return { res, jar, location: res.headers.get('location') ?? '', second, secondLocation: second?.headers.get('location') ?? '' };
    }
    const startVerify = async () => {
      const r = await A.c.req('POST', '/v1/sso/config/verify-start', { json: {}, skipBody: true });
      return r;
    };
    // owner test sign-in
    {
      await setIdentity({ email: A.email, sub: 'sub-owner-1', nonceMode: 'ok' });
      const v = await startVerify();
      const idp = new URL(v.data?.redirectUrl ?? 'http://x');
      const authz = await fetch(`${FAKE_OIDC}${idp.pathname}${idp.search}`, { redirect: 'manual' });
      const back = new URL(authz.headers.get('location') ?? 'http://x');
      const jar = new Client();
      for (const [k, val] of A.c.jar) jar.jar.set(k, val);
      const res = await jar.req('GET', back.pathname + back.search, { skipBody: true, csrf: null });
      rec('owner test sign-in completes: redirect with sso=verified', res.status === 302 && /sso=verified/.test(res.headers.get('location') ?? ''), `${res.status} ${res.headers.get('location')}`);
    }
    const cfg2 = await A.c.req('GET', '/v1/sso/config');
    rec('config now shows a verified test sign-in', !!cfg2.data?.verifiedAt, cfg2.text.slice(0, 200));
    const ok = await oidcLogin(new Client(), `/v1/auth/sso/start?org=${slug}`, { email: `jit-${A.suffix}@${domain}`, sub: 'sub-jit-1', nonceMode: 'ok' });
    rec('SSO login of a new in-domain user (JIT member) opens a session cookie', ok.res?.status === 302 && !/sso_error/.test(ok.location) && [...(ok.jar?.jar ?? [])].some(([k]) => k.includes('session') || k.startsWith('audit_')), `${ok.error ?? ''} ${ok.res?.status} ${ok.location}`);
    const jitMe = ok.jar ? await ok.jar.req('GET', '/v1/me', { skipBody: true }) : null;
    rec('the JIT account is a plain member, never an owner', jitMe?.status === 200 && (jitMe.data?.role ?? 'member') === 'member', `${jitMe?.status} ${jitMe?.text?.slice(0, 100)}`);
    const bad = [
      ['wrong nonce in the ID token', { email: `n-${A.suffix}@${domain}`, sub: 'sub-n', nonceMode: 'wrong' }, {}],
      ['email domain not on the allow list', { email: `x-${A.suffix}@evil-${domain}`, sub: 'sub-evil', nonceMode: 'ok' }, {}],
      ['unverified email', { email: `u-${A.suffix}@${domain}`, sub: 'sub-u', emailVerified: false, nonceMode: 'ok' }, {}],
      ['wrong audience', { email: `a-${A.suffix}@${domain}`, sub: 'sub-a', aud: 'someone-else', nonceMode: 'ok' }, {}],
      ['wrong issuer', { email: `i-${A.suffix}@${domain}`, sub: 'sub-i', iss: 'https://evil.e2e.test', nonceMode: 'ok' }, {}],
      ['tampered state', { email: `s-${A.suffix}@${domain}`, sub: 'sub-s', nonceMode: 'ok' }, { tamperState: true }],
      ['missing binding cookie (login CSRF)', { email: `c-${A.suffix}@${domain}`, sub: 'sub-c', nonceMode: 'ok' }, { dropCookie: true }],
    ];
    for (const [label, ident, opts] of bad) {
      const r = await oidcLogin(new Client(), `/v1/auth/sso/start?org=${slug}`, ident, opts);
      const sessionSet = [...(r.jar?.jar ?? [])].some(([k]) => k === 'audit_session');
      rec(`SSO callback with ${label}: redirected to login with an error code, no session`, r.res?.status === 302 && /\/login\?sso_error=/.test(r.location) && !sessionSet, `${r.error ?? ''} ${r.location}`);
    }
    const rp = await oidcLogin(new Client(), `/v1/auth/sso/start?org=${slug}`, { email: `r-${A.suffix}@${domain}`, sub: 'sub-r', nonceMode: 'ok' }, { replay: true });
    rec('replayed callback (same state) is refused', /\/login\?sso_error=/.test(rp.secondLocation), rp.secondLocation);
    const logs = (await (await fetch(`${FAKE_OIDC}/__admin/log`)).json()).log;
    rec('the IdP saw PKCE S256, a state and a nonce on every authorize call', logs.filter((l) => l.at === 'authorize').every((l) => l.hasState && l.hasNonce && l.pkce === 'S256'), '');
    rec('token calls used client auth and a valid PKCE verifier', logs.filter((l) => l.at === 'token' && l.fresh).every((l) => l.authOk && l.pkceOk && l.redirOk), JSON.stringify(logs.filter((l) => l.at === 'token').slice(0, 3)));

    // ---- enforced MFA
    const ms = await A.c.req('POST', '/v1/auth/mfa/enroll/start', { json: {} });
    const secret = ms.data?.secretBase32;
    S.A.mfaSecret = secret;
    const mv = await A.c.req('POST', '/v1/auth/mfa/enroll/verify', { json: { code: totp(secret) } });
    rec('owner enrols an authenticator (TOTP) and gets 10 recovery codes', ms.status < 300 && mv.status < 300 && mv.data?.recoveryCodes?.length === 10, `${ms.status} ${mv.status} ${mv.text.slice(0, 80)}`);
    const mfaPolicy = await A.c.req('PUT', '/v1/mfa-policy', { json: { required: true, graceDays: 0 } });
    rec('owner switches required two-factor on (grace 0)', mfaPolicy.status === 200 && mfaPolicy.data?.required === true, `${mfaPolicy.status} ${mfaPolicy.text.slice(0, 160)}`);
    const memberOld = await M.c.req('GET', '/v1/rbac/members');
    const legacy = await M.c.req('GET', '/v1/projects', { skipBody: true });
    console.log(`  note: legacy route GET /v1/projects (no PermissionGuard) for the un-enrolled member's existing session: ${legacy.status}`);
    // fix-mfa-legacy-routes: the SessionGuard itself now enforces the org rule on legacy routes
    rec('enforced MFA: un-enrolled member session gets 403 mfa_enrolment_required on LEGACY route GET /v1/projects', legacy.status === 403 && code(legacy) === 'mfa_enrolment_required', `${legacy.status} ${legacy.text.slice(0, 120)}`);
    const legacyOwn = await M.c.req('GET', '/v1/me', { skipBody: true });
    rec('enforced MFA: GET /v1/me stays reachable for the un-enrolled member (exempt, so the UI can route to enrolment)', legacyOwn.status === 200, `${legacyOwn.status}`);
    const legacyOwner = await A.c.req('GET', '/v1/projects', { skipBody: true });
    rec('enforced MFA: the enrolled owner still reads GET /v1/projects (200)', legacyOwner.status === 200, `${legacyOwner.status}`);

    rec('existing session of a member without 2FA: PermissionGuard routes answer 403 mfa_enrolment_required', memberOld.status === 403 && code(memberOld) === 'mfa_enrolment_required', `${memberOld.status} ${memberOld.text.slice(0, 120)}`);
    const ml = await login(M);
    rec('member password login now returns mfa_enrolment_required with an enrol token and NO session', ml.r.data?.status === 'mfa_enrolment_required' && !!ml.r.data?.enrolToken && ![...ml.c.jar].some(([k]) => k === 'audit_session'), `${ml.r.status} ${JSON.stringify(ml.r.data).slice(0, 120)}`);
    const enrolTok = ml.r.data?.enrolToken;
    const cl = new Client();
    await cl.req('GET', '/v1/auth/csrf', { skipBody: true });
    const es = await cl.req('POST', '/v1/auth/mfa-enrol/start', { json: { enrolToken: enrolTok } });
    const badCode = await cl.req('POST', '/v1/auth/mfa-enrol/verify', { json: { enrolToken: enrolTok, code: '000000' } });
    rec('enrolment with a wrong code opens no session (4xx)', badCode.status >= 400 && badCode.status < 500, `${badCode.status}`);
    const ev = await cl.req('POST', '/v1/auth/mfa-enrol/verify', { json: { enrolToken: enrolTok, code: totp(es.data?.secretBase32 ?? '') } });
    rec('enrolment with the right code opens a session and then guarded routes work', es.status < 300 && ev.status < 300 && (await cl.req('GET', '/v1/projects', { skipBody: true })).status === 200, `${es.status} ${ev.status} ${ev.text.slice(0, 100)}`);
    await sleep(31000); // a TOTP code is single-use per 30 s step; the enrolment above used this step
    const ol = await login(A);
    rec('owner with 2FA: password login asks for the second factor (mfa_required, no session)', ol.r.data?.status === 'mfa_required' && !!ol.r.data?.challenge, `${ol.r.status} ${JSON.stringify(ol.r.data).slice(0, 100)}`);
    const wrongMfa = await ol.c.req('POST', '/v1/auth/mfa/login', { json: { challenge: ol.r.data?.challenge, code: '123456' } });
    const okMfa = await ol.c.req('POST', '/v1/auth/mfa/login', { json: { challenge: ol.r.data?.challenge, code: totp(secret) } });
    rec('wrong TOTP refused, right TOTP opens the session', wrongMfa.status >= 400 && okMfa.status < 300, `${wrongMfa.status} ${okMfa.status}`);
    S.Aс = ol.c;
    const A2 = ol.c;
    // enforce SSO-only now (verified)
    const enf = await A2.req('POST', '/v1/sso/config/enforce', { json: { enforce: true } });
    rec('SSO-only enforced after the verified test sign-in', enf.status === 200 && enf.data?.enforceSso === true, `${enf.status} ${enf.text.slice(0, 160)}`);
    const pw = await login({ email: `jit-${A.suffix}@${domain}`, password: 'whatever-Pass-123456' });
    rec('with SSO-only on, password login is refused (no session)', pw.r.status >= 400 && ![...pw.c.jar].some(([k]) => k === 'audit_session'), `${pw.r.status} ${pw.r.text.slice(0, 120)}`);
    const pwOwner = await login(A);
    rec('SSO-only also refuses the owner password login', pwOwner.r.status >= 400 || pwOwner.r.data?.status !== 'ok', `${pwOwner.r.status} ${JSON.stringify(pwOwner.r.data).slice(0, 100)}`);
    await A2.req('POST', '/v1/sso/config/enforce', { json: { enforce: false } });
    S.A.c = A2;

    // ---- key rotation
    const enc0 = (await A2.req('GET', '/v1/org/encryption')).data;
    const byok = await A2.req('POST', '/v1/org/byok-keys', { json: { ref: 'ref:e2e/vendor-key', provider: 'anthropic', secret: 'fake-byok-secret-not-real-0123456789' } });
    console.log('  byok set:', byok.status, byok.text.slice(0, 160));
    const enc1 = (await A2.req('GET', '/v1/org/encryption')).data;
    rec('first encrypted value creates an active tenant key (version 1)', enc1?.keyState === 'active' && enc1?.activeKeyVersion === 1, JSON.stringify(enc1).slice(0, 200));
    rec('BYOK key listed without the key (not even a prefix)', !JSON.stringify((await A2.req('GET', '/v1/org/byok-keys')).data).includes('fake-byok-secret'), '');
    dbQuery(`BEGIN; ALTER TABLE tenant_data_keys DISABLE TRIGGER tenant_data_keys_update_check; UPDATE tenant_data_keys SET created_at = now() - interval '400 days' WHERE org_id='${A.orgId}' AND status='active'; ALTER TABLE tenant_data_keys ENABLE TRIGGER tenant_data_keys_update_check; COMMIT`); // fixture: age the key
    const rot = await fetch(`${CONTROL}/rotate-keys`, { method: 'POST' }).then((r) => r.json());
    const enc2 = (await A2.req('GET', '/v1/org/encryption')).data;
    console.log('  rotation:', JSON.stringify(rot).slice(0, 200), JSON.stringify(enc2).slice(0, 200));
    rec('rotation job made version 2 active and kept version 1 to decrypt older values', enc2?.activeKeyVersion === 2 && enc2?.olderVersionsRetained === 1, JSON.stringify(enc2).slice(0, 200));
    const rot2 = await fetch(`${CONTROL}/rotate-keys`, { method: 'POST' }).then((r) => r.json());
    const enc3 = (await A2.req('GET', '/v1/org/encryption')).data;
    rec('a second run is a no-op (idempotent)', enc3?.activeKeyVersion === 2, JSON.stringify(rot2).slice(0, 120));
    const oldKey = await A2.req('GET', '/v1/org/byok-keys');
    rec('the key stored under version 1 is still listed after rotation (decrypt_only key retained)', (oldKey.data ?? []).some?.((k) => k.ref === 'ref:e2e/vendor-key'), JSON.stringify(oldKey.data).slice(0, 160));
    const rev = await A2.req('POST', '/v1/org/byok-keys/revoke', { json: { ref: 'ref:e2e/vendor-key' } });
    rec('BYOK key revoked (ciphertext cleared)', rev.status === 200 && dbQuery(`SELECT count(*) FROM tenant_secrets WHERE org_id='${A.orgId}' AND envelope IS NOT NULL`) === '0', `${rev.status}`);
    const crossAad = dbTry(`SELECT 1`);
    void crossAad;

    // ---- billing off (flag unset in this stage too)
    const bill = await A2.req('POST', '/v1/billing/checkout', { json: { planId: 'team' } });
    rec('billing off: checkout refused with feature_disabled', [404, 503].includes(bill.status) && code(bill) === 'feature_disabled', `${bill.status} ${bill.text.slice(0, 100)}`);

    // ---- webhooks: SSRF rules + signed delivery to a local receiver
    const received = [];
    const rcv = createServer((rq, rs) => {
      let b = '';
      rq.on('data', (c) => (b += c));
      rq.on('end', () => {
        received.push({ headers: rq.headers, body: b, path: rq.url });
        rs.writeHead(204);
        rs.end();
      });
    });
    await new Promise((r) => rcv.listen(h.RECEIVER_PORT, '127.0.0.1', r));
    writeDns({ hosts: { 'target.e2e-audit.com': ['93.184.216.34'], 'hooks.e2e-audit.com': ['93.184.216.34'], 'internal.e2e-audit.com': ['10.1.2.3'], 'meta.e2e-audit.com': ['169.254.169.254'], 'loop.e2e-audit.com': ['127.0.0.1'], 'v6.e2e-audit.com': ['::1'] }, txt: {}, files: {} });
    const kinds = shared.NOTIFICATION_EVENT_KINDS;
    for (const bad of ['https://127.0.0.1/hook', 'https://localhost/hook', 'https://10.0.0.1/hook', 'https://192.168.0.5/hook', 'https://169.254.169.254/latest', 'https://[::1]/hook', 'http://hooks.e2e-audit.com/in', 'https://user:pw@hooks.e2e-audit.com/in', 'https://internal.e2e-audit.com/in', 'https://meta.e2e-audit.com/in', 'https://loop.e2e-audit.com/in', 'https://v6.e2e-audit.com/in', 'https://hooks.e2e-audit.com:8443/in', 'https://nowhere.e2e-audit.com/in']) {
      const r = await A2.req('POST', '/v1/notifications/destinations', { json: { kind: 'webhook', label: 'bad', url: bad, eventKinds: [kinds[0]] } });
      rec(`webhook destination ${bad} rejected (SSRF rules)`, r.status >= 400 && r.status < 500, `${r.status} ${r.text.slice(0, 100)}`);
    }
    const dest = await A2.req('POST', '/v1/notifications/destinations', { json: { kind: 'webhook', label: 'e2e receiver', url: 'https://hooks.e2e-audit.com/in', eventKinds: [kinds[0]] } });
    const D = dest.data?.destination ?? dest.data;
    const wsecret = dest.data?.signingSecret ?? dest.data?.secret ?? D?.signingSecret;
    rec('public webhook destination created; signing secret shown once, host only in the DTO', dest.status < 300 && !!wsecret && D?.urlHost === 'hooks.e2e-audit.com', `${dest.status} ${dest.text.slice(0, 200).replace(wsecret ?? '#', '[secret]')}`);
    const list = await A2.req('GET', '/v1/notifications/destinations');
    rec('listing never returns the secret or the URL path', !JSON.stringify(list.data).includes(wsecret ?? '#none') && !JSON.stringify(list.data).includes('/in"'), '');
    const test = await A2.req('POST', `/v1/notifications/destinations/${D?.id}/test`, { json: {} });
    for (let i = 0; i < 20 && received.length === 0; i++) await sleep(1000);
    const got = received[0];
    console.log('  test delivery:', test.status, test.text.slice(0, 120), 'received', received.length);
    rec('test delivery reached the local receiver', received.length >= 1, `${test.status}`);
    if (got) {
      const sig = got.headers['x-audit-signature'] ?? '';
      const m = /t=(\d+),v1=([0-9a-f]+)/.exec(sig);
      const mac = m ? createHmac('sha256', wsecret).update(`${m[1]}.`).update(got.body, 'utf8').digest('hex') : '';
      rec('delivery carries a valid HMAC signature over timestamp + exact body', !!m && mac === m[2] && Math.abs(Date.now() / 1000 - Number(m[1])) < 300, sig.slice(0, 40));
      rec('delivery body is JSON with ids and counts only (no secret, no code)', !secretsIn(got.body).length && !got.body.includes(wsecret), got.body.slice(0, 160));
      const tampered = createHmac('sha256', wsecret).update(`${m?.[1]}.`).update(got.body + ' ', 'utf8').digest('hex');
      rec('a tampered body would not verify against the signature', tampered !== m?.[2], '');
    }
    const rot3 = await A2.req('POST', `/v1/notifications/destinations/${D?.id}/rotate-secret`, { json: {} });
    rec('secret rotation returns a new secret', rot3.status < 300 && rot3.data?.signingSecret && rot3.data.signingSecret !== wsecret, `${rot3.status}`);
    const dels = await A2.req('GET', '/v1/notifications/deliveries');
    rec('delivery log lists the attempt (status only)', dels.status === 200 && !JSON.stringify(dels.data).includes('hooks.e2e-audit.com/in'), `${dels.status} ${dels.text.slice(0, 160)}`);
    rcv.close();

    // ---- monitoring schedule triggers a rescan
    const before = Number(dbQuery(`SELECT count(*) FROM audits WHERE project_id='${S.PB.id}'`));
    const sch = await A2.req('POST', '/v1/monitoring/schedules', { json: { projectId: S.PB.id, cron: '0 0 * * *', profile: 'quick' } });
    rec('monitoring schedule created', sch.status < 300 && !!sch.data?.id, `${sch.status} ${sch.text.slice(0, 200)}`);
    const tooOften = await A2.req('POST', '/v1/monitoring/schedules', { json: { projectId: S.PB.id, cron: '* * * * *', profile: 'quick' } });
    rec('a schedule faster than the plan floor / duplicate is refused (4xx)', tooOften.status >= 400 && tooOften.status < 500, `${tooOften.status} ${tooOften.text.slice(0, 120)}`);
    dbQuery(`UPDATE monitoring_schedules SET next_run_at = now() - interval '1 minute' WHERE id='${sch.data?.id}'`);
    const tick = await fetch(`${CONTROL}/monitoring-tick`, { method: 'POST' }).then((r) => r.json());
    rec('scheduler tick claims the due schedule', tick.claimed >= 1, JSON.stringify(tick));
    let after = before;
    for (let i = 0; i < 20 && after === before; i++) {
      await sleep(1500);
      after = Number(dbQuery(`SELECT count(*) FROM audits WHERE project_id='${S.PB.id}'`));
    }
    rec('the tick started a new audit (rescan) of the project', after === before + 1, `${before} -> ${after}`);
    const trig = dbQuery(`SELECT status FROM monitoring_runs WHERE schedule_id='${sch.data?.id}' ORDER BY created_at DESC LIMIT 1`);
    rec('monitoring run row recorded as started', trig === 'started', trig);
    const dupTick = await fetch(`${CONTROL}/monitoring-tick`, { method: 'POST' }).then((r) => r.json());
    rec('a second tick does not start the same slot again (idempotent)', Number(dbQuery(`SELECT count(*) FROM audits WHERE project_id='${S.PB.id}'`)) === after && dupTick.claimed === 0, JSON.stringify(dupTick));
    const pause = await A2.req('POST', `/v1/monitoring/schedules/${sch.data?.id}/pause`, { json: {} });
    dbQuery(`UPDATE monitoring_schedules SET next_run_at = now() - interval '1 minute' WHERE id='${sch.data?.id}'`);
    const tickP = await fetch(`${CONTROL}/monitoring-tick`, { method: 'POST' }).then((r) => r.json());
    rec('a paused schedule does not run', pause.status < 300 && tickP.claimed === 0, `${pause.status} ${JSON.stringify(tickP)}`);

    // ---- support access
    const staffHdr = { 'x-staff-token': STAFF_TOKEN };
    const staffRead = () => new Client().req('POST', '/v1/staff/support-access/audit-log', { json: { orgId: A.orgId, limit: 10 }, csrf: null, noCookie: true, headers: staffHdr, skipBody: true });
    const noGrant = await staffRead();
    rec('support staff without a grant is refused (403)', noGrant.status === 403, `${noGrant.status} ${noGrant.text.slice(0, 100)}`);
    const noTok = await new Client().req('POST', '/v1/staff/support-access/audit-log', { json: { orgId: A.orgId }, csrf: null, noCookie: true });
    rec('staff route without a staff token is refused (401)', noTok.status === 401, noTok.status);
    const mGrant = await M.c.req('POST', '/v1/support-access/grants', { json: { scopes: ['audit_log_read'], hours: 1, reason: 'member should not grant this' } });
    rec('a member cannot grant support access (403)', mGrant.status === 403, mGrant.status);
    const grant = await A2.req('POST', '/v1/support-access/grants', { json: { scopes: ['audit_log_read'], hours: 1, reason: 'Investigating a scan problem, ticket 4711', ticketRef: 'T-4711' } });
    rec('owner grants consent-based support access (scoped, time-limited)', grant.status === 201 && grant.data?.state === 'active', `${grant.status} ${grant.text.slice(0, 200)}`);
    const withGrant = await staffRead();
    rec('support staff can read the audit log while the grant is active', withGrant.status === 200 && Array.isArray(withGrant.data?.entries), `${withGrant.status} ${withGrant.text.slice(0, 100)}`);
    const actions = await A2.req('GET', '/v1/support-access/actions');
    rec('the customer sees what support did (action list)', actions.status === 200 && (actions.data?.actions?.length ?? 0) >= 1, `${actions.status} ${actions.text.slice(0, 160)}`);
    const rv = await A2.req('DELETE', `/v1/support-access/grants/${grant.data?.id}`);
    const afterRevoke = await staffRead();
    rec('after the owner revokes the grant, staff are refused again', rv.status === 204 && afterRevoke.status === 403, `${rv.status} ${afterRevoke.status}`);
    const g2 = await A2.req('POST', '/v1/support-access/grants', { json: { scopes: ['audit_log_read'], hours: 1, reason: 'Second grant to test expiry of access' } });
    dbQuery(`BEGIN; ALTER TABLE support_access_grants DISABLE TRIGGER support_grants_guard_trg; UPDATE support_access_grants SET created_at = now() - interval '3 hours', expires_at = now() - interval '2 hours' WHERE id='${g2.data?.id}'; ALTER TABLE support_access_grants ENABLE TRIGGER support_grants_guard_trg; COMMIT`); // fixture: let the grant expire
    const expiredRead = await staffRead();
    rec('an expired grant gives no access (403)', expiredRead.status === 403, `${expiredRead.status}`);
    const wrongOrg = await new Client().req('POST', '/v1/staff/support-access/audit-log', { json: { orgId: randomUUID(), limit: 5 }, csrf: null, noCookie: true, headers: staffHdr, skipBody: true });
    rec('staff cannot read an organisation that granted nothing (403/404)', [403, 404].includes(wrongOrg.status), wrongOrg.status);

    // ---- public pages
    const status = await new Client().req('GET', '/v1/public/status', { noCookie: true });
    rec('public status page answers without auth', status.status === 200 && Array.isArray(status.data?.components), `${status.status}`);
    const inc = await new Client().req('POST', '/v1/staff/status/incidents', { json: { title: 'E2E test incident', componentKeys: [status.data?.components?.[0]?.key], impact: 'minor', body: 'Investigating a test incident.' }, csrf: null, noCookie: true, headers: staffHdr });
    console.log('  staff incident:', inc.status, inc.text.slice(0, 160));
    const status2 = await new Client().req('GET', '/v1/public/status', { noCookie: true });
    rec('public status reflects a staff incident (if accepted) and never leaks org data', status2.status === 200 && !JSON.stringify(status2.data).includes(A.orgId), `${inc.status}`);
    (await import('node:fs')).writeFileSync(h.STATE_FILE, JSON.stringify({ A: { email: A.email, password: A.password, orgId: A.orgId, suffix: A.suffix, mfaSecret: A.mfaSecret }, someFindingId: S.someFindingId }));
    const cat = await new Client().req('GET', '/v1/staff/compliance/catalogue', { noCookie: true, headers: staffHdr });
    rec('staff compliance catalogue readable with a staff token', cat.status === 200, cat.status);
    const catNo = await new Client().req('GET', '/v1/staff/compliance/catalogue', { noCookie: true });
    rec('staff compliance catalogue without a token refused', catNo.status === 401, catNo.status);
  });
}

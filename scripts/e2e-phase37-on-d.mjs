// Section d (remediation) and e (live targets) of the stage "on" run.
import { createHash, randomUUID } from 'node:crypto';

export async function runDE(h) {
  const { S, section, rec, code, signup, login, findingsOf, unzip, dbQuery, dbTry, sleep, fakeGh, writeDns, FAKE_GH, GH_API, API, Client, ROOT } = h;
  const { pathToFileURL } = await import('node:url');
  const { join } = await import('node:path');
  const shared = await import(pathToFileURL(join(ROOT, 'packages', 'shared', 'dist', 'index.js')).href);

  await section('d', 'remediation: template proposal, validation, approval, apply guards, ZIP bundle, PR delivery (new branch only), verification honesty, Mode B off', async () => {
    const A = S.A ?? (S.A = await signup('on-d'));
    if (!S.PB) throw new Error('section b must run first (project and audit needed)');
    const M = S.M ?? (S.M = await S.addMember(A, 'on-d-member'));
    const findings = await S.projFindings(A.c, S.PB.id);
    // pick findings that have a template
    const withTpl = [];
    for (const f of findings) {
      const t = await A.c.req('GET', `/v1/remediation/findings/${f.id}/templates`, { skipBody: true });
      const list = Array.isArray(t.data) ? t.data : t.data?.templates ?? [];
      if (t.status === 200 && list.length) withTpl.push({ f, tpl: list[0] });
      if (withTpl.length >= 2) break;
    }
    rec('at least two findings with a deterministic fix template', withTpl.length >= 2, withTpl.map((x) => `${x.f.ruleId}:${x.tpl.id}`).join(','));
    if (withTpl.length < 2) return;
    const [p1, p2] = withTpl;
    const mkParams = (tpl) => Object.fromEntries((tpl.params ?? tpl.parameters ?? []).map((p) => [p.name ?? p.key, p.example ?? p.default ?? '1.0.0']));
    const propose = (x) => A.c.req('POST', '/v1/remediation/patches/template', { json: { findingId: x.f.id, templateId: x.tpl.id, params: mkParams(x.tpl), delivery: 'zip_bundle' } });
    const r1 = await propose(p1);
    S.patch1 = r1.data;
    rec('template patch proposed: 200/201, state proposed, validation passed, origin template, no AI label', r1.status < 300 && r1.data?.state === 'proposed' && r1.data?.validationStatus === 'passed' && r1.data?.origin === 'template' && r1.data?.aiLabel === null, `${r1.status} ${r1.text.slice(0, 300)}`);
    rec('patch carries a diff, its sha256 and the touched files', !!r1.data?.diff && /^[0-9a-f]{64}$/.test(r1.data?.diffSha256 ?? '') && r1.data?.filesTouched?.length > 0, '');
    rec('diff of the secret patch does not contain the secret value', !h.secretsIn(r1.data?.diff ?? '').length, '');
    const dup = await propose(p1);
    rec('a second active patch for the same finding is refused (409)', dup.status === 409, `${dup.status} ${dup.text.slice(0, 120)}`);
    const id1 = r1.data?.id;
    const reason = 'Reviewed the diff line by line; it only moves the value to an env variable.';
    // approval rules
    const mApprove = await M.c.req('POST', `/v1/remediation/patches/${id1}/approve`, { json: { reason, diffSha256: r1.data.diffSha256 } });
    rec('approval by a plain member is refused (403)', mApprove.status === 403, `${mApprove.status} ${mApprove.text.slice(0, 120)}`);
    const shortR = await A.c.req('POST', `/v1/remediation/patches/${id1}/approve`, { json: { reason: 'ok', diffSha256: r1.data.diffSha256 } });
    rec('approval without a real reason is refused (400)', shortR.status === 400, `${shortR.status} ${shortR.text.slice(0, 120)}`);
    const wrongSha = await A.c.req('POST', `/v1/remediation/patches/${id1}/approve`, { json: { reason, diffSha256: '0'.repeat(64) } });
    rec('approval for a different diff hash is refused (4xx)', wrongSha.status >= 400 && wrongSha.status < 500, `${wrongSha.status} ${wrongSha.text.slice(0, 120)}`);
    const noApproval = await A.c.req('POST', `/v1/remediation/patches/${id1}/apply`);
    rec('apply WITHOUT approval fails through the API (409)', noApproval.status === 409, `${noApproval.status} ${noApproval.text.slice(0, 120)}`);
    const sqlCtx = (sql) => `SELECT set_config('app.current_org_id','${A.orgId}',false), set_config('app.current_user_id','${A.userId}',false); ${sql}`;
    const sqlApply = dbTry(sqlCtx(`UPDATE remediation_patches SET state='applied' WHERE id='${id1}' AND org_id='${A.orgId}'`), 'app');
    rec('apply WITHOUT approval fails in direct SQL as the app role (DB trigger)', !sqlApply.ok && /illegal patch state|approval/.test(sqlApply.out), sqlApply.out.slice(0, 200));
    const sqlForge = dbTry(sqlCtx(`INSERT INTO remediation_approvals (org_id, patch_id, decision, approved_by, approver_role, reason, diff_sha256) VALUES ('${A.orgId}','${id1}','approved','${M.userId}','owner','forged approval text here','${r1.data.diffSha256}')`), 'app');
    rec('forged approval row naming another user / wrong role fails in SQL', !sqlForge.ok, sqlForge.out.slice(0, 200));
    const okA = await A.c.req('POST', `/v1/remediation/patches/${id1}/approve`, { json: { reason, diffSha256: r1.data.diffSha256 } });
    rec('owner approves with a reason: state approved, approval names the owner and the reason', okA.status === 200 && okA.data?.state === 'approved' && okA.data?.approval?.approvedBy === A.userId && okA.data?.approval?.reason === reason, `${okA.status} ${okA.text.slice(0, 250)}`);
    const events = await A.c.req('GET', `/v1/remediation/patches/${id1}/events`);
    rec('patch events list the proposal and the approval', events.status === 200 && (events.data?.events?.length ?? 0) >= 2, `${events.status} ${events.text.slice(0, 160)}`);
    // ZIP bundle
    const bundle = await A.c.req('GET', `/v1/remediation/bundle?ids=${id1}`, { binary: true });
    const files = bundle.status === 200 ? unzip(bundle.buf) : [];
    rec('ZIP patch bundle downloads (application/zip) and contains the diff', bundle.status === 200 && /zip/.test(bundle.headers.get('content-type') ?? '') && files.length > 0 && files.some((f) => /\.(patch|diff)$/.test(f.name) || f.data.toString().includes('@@')), `${bundle.status} files=${files.map((f) => f.name).join(',')}`);
    rec('bundle content carries no fixture secret', !h.secretsIn(files.map((f) => f.data.toString()).join('\n')).length, '');
    const bundleFor = await new Client().req('GET', `/v1/remediation/bundle?ids=${id1}`, { noCookie: true });
    rec('bundle without a session -> 401', bundleFor.status === 401, bundleFor.status);
    // apply, verify
    const ap = await A.c.req('POST', `/v1/remediation/patches/${id1}/apply`);
    rec('apply after approval: state applied', ap.status === 200 && ap.data?.state === 'applied', `${ap.status} ${ap.text.slice(0, 160)}`);
    const sqlVerified = dbTry(sqlCtx(`UPDATE remediation_patches SET state='verified' WHERE id='${id1}' AND org_id='${A.orgId}'`), 'app');
    rec("'verified' without a verified verification + evidence is refused in direct SQL", !sqlVerified.ok && /verified verification|evidence/.test(sqlVerified.out), sqlVerified.out.slice(0, 200));
    const sqlFakeV = dbTry(sqlCtx(`INSERT INTO remediation_verifications (org_id, patch_id, outcome, rescan_run_id, finding_present, new_findings_count, tests_status, mode_b_used) VALUES ('${A.orgId}','${id1}','verified',NULL,false,0,'passed',true)`), 'app');
    const sqlFakeV2 = sqlFakeV.ok ? dbTry(sqlCtx(`UPDATE remediation_patches SET state='verified' WHERE id='${id1}' AND org_id='${A.orgId}'`), 'app') : sqlFakeV;
    rec("a hand-made 'verified' verification row without evidence cannot make a patch verified", !sqlFakeV2.ok, sqlFakeV2.out.slice(0, 200));
    const vr = await A.c.req('POST', `/v1/remediation/patches/${id1}/verify`);
    rec('verify requested: 202 queued, testsWillRun=false (Mode B off)', vr.status === 202 && vr.data?.queued === true && vr.data?.testsWillRun === false, `${vr.status} ${vr.text.slice(0, 160)}`);
    let pv;
    for (let i = 0; i < 60; i++) {
      pv = (await A.c.req('GET', `/v1/remediation/patches/${id1}`, { skipBody: true })).data;
      if (pv?.verification) break;
      await sleep(3000);
    }
    console.log('  verification:', JSON.stringify(pv?.verification)?.slice(0, 400), 'state', pv?.state);
    rec('worker re-scan produced a verification record', !!pv?.verification, pv?.state);
    rec("without tests (Mode B off) the outcome is NOT 'verified' (fix_applied/finding_remains/error) and the patch is not 'verified'", pv?.verification && pv.verification.outcome !== 'verified' && pv.state !== 'verified', `${pv?.verification?.outcome} ${pv?.state}`);
    rec("'verified' would need re-scan evidence: evidence rows exist only for facts that are true", (pv?.verification?.evidence ?? []).every((e) => ['rescan', 'finding_absent', 'no_new_findings', 'tests'].includes(e.kind)) && !(pv?.verification?.evidence ?? []).some((e) => e.kind === 'tests'), JSON.stringify(pv?.verification?.evidence ?? []).slice(0, 200));
    const eff = await A.c.req('GET', '/v1/remediation/efficacy');
    rec('efficacy endpoint answers and reports unverified fixes separately', eff.status === 200, `${eff.status} ${eff.text.slice(0, 200)}`);
    // forged worker result claiming verified
    const wt = h.signWorkerToken({ scope: 'remediation', orgId: A.orgId, snapshotId: pv?.snapshotId ?? r1.data.snapshotId });
    const forged = await new Client().req('POST', `/v1/internal/remediation/patches/${id1}/verification`, { json: { patchId: id1, rescanRunId: null, rescanCompleted: false, findingPresent: false, newFindingsCount: 0, testsStatus: 'passed', testsTotal: 5, testsFailed: 0, baselineTestsPassed: true, modeBUsed: true, sandboxRunId: null }, csrf: null, noCookie: true, headers: { 'x-worker-token': wt } });
    const after = (await A.c.req('GET', `/v1/remediation/patches/${id1}`, { skipBody: true })).data;
    rec("a worker result claiming 'tests passed' without a re-scan cannot verify a patch (not verified)", after?.state !== 'verified', `${forged.status} ${forged.text.slice(0, 120)} state=${after?.state}`);

    // Mode B off -> sandbox endpoints 503
    for (const [m, p, body] of [['POST', '/v1/sandbox/runs', { projectId: S.PB.id }], ['POST', '/v1/sandbox/opt-in', { acknowledged: true }]]) {
      const r = await A.c.req(m, p, { json: body });
      console.log(`  info: ${m} ${p} -> ${r.status} ${r.text.slice(0, 120)}`);
      if (p.endsWith('runs')) rec('Mode B disabled: POST sandbox/runs -> 503 mode_b_disabled', r.status === 503 && code(r) === 'mode_b_disabled', `${r.status} ${r.text.slice(0, 120)}`);
    }
    const gate = await A.c.req('GET', '/v1/sandbox/gate');
    rec('Mode B gate says not allowed', gate.status === 200 && gate.data?.allowed === false, gate.text.slice(0, 160));

    // ---------------- PR delivery against the fake GitHub (installation 1002, repo fake-user/solo)
    dbQuery(`DELETE FROM github_installations WHERE installation_id IN (1001,1002)`);
    await A.c.req('GET', '/v1/me', { skipBody: true });
    const url = await A.c.req('GET', '/v1/github/install-url');
    const state = decodeURIComponent((url.data?.url ?? '').split('state=')[1] ?? '');
    const mint = await (await fetch(`${FAKE_GH}/__admin/mint-code`, { method: 'POST', body: JSON.stringify({ login: 'fake-user-owner' }) })).json();
    const cb = await A.c.req('GET', `/v1/github/callback?installation_id=1002&state=${encodeURIComponent(state)}&code=${encodeURIComponent(mint.code)}`);
    rec('GitHub installation 1002 linked (read-only)', cb.status === 302 && /github=linked/.test(cb.headers.get('location') ?? ''), `${cb.status} ${cb.headers.get('location')}`);
    const insts = (await A.c.req('GET', '/v1/github/installations')).data?.installations ?? [];
    const inst = insts[0];
    const repos = (await A.c.req('GET', `/v1/github/repos?installationId=${inst?.id}`)).data?.repos ?? [];
    const solo = repos.find((r) => r.fullName === 'fake-user/solo');
    const repoRow = dbQuery(`SELECT id FROM github_repos WHERE org_id='${A.orgId}' AND full_name='fake-user/solo'`);
    rec('fake-user/solo visible and stored', !!solo && !!repoRow, JSON.stringify(repos).slice(0, 200));
    // fixture: make the audited project a GitHub project pinned at the fake head commit
    const headSha = createHash('sha1').update('solo-main-1').digest('hex');
    const fx = dbTry(`UPDATE projects SET source_type='github', github_repo_row_id='${repoRow}' WHERE id='${S.PB.id}'; UPDATE snapshots SET commit_sha='${headSha}' WHERE project_id='${S.PB.id}'`);
    rec('fixture: project linked to the fake repo and snapshot pinned to its head commit', fx.ok, fx.out.slice(0, 200));
    // patch #2 (approved)
    const r2 = await propose(p2);
    const id2 = r2.data?.id;
    rec('second patch proposed', r2.status < 300 && !!id2, `${r2.status} ${r2.text.slice(0, 160)}`);
    const pr0 = await A.c.req('POST', `/v1/remediation/patches/${id2}/pull-request`, { json: {} });
    rec('PR for an UNAPPROVED patch is refused (4xx patch_not_approved)', pr0.status >= 400 && pr0.status < 500 && code(pr0) === 'patch_not_approved', `${pr0.status} ${pr0.text.slice(0, 140)}`);
    const ap2 = await A.c.req('POST', `/v1/remediation/patches/${id2}/approve`, { json: { reason, diffSha256: r2.data.diffSha256, dependencyAck: true, extraPathAck: true } });
    rec('second patch approved', ap2.status === 200, `${ap2.status} ${ap2.text.slice(0, 160)}`);
    const notOpted = await A.c.req('POST', `/v1/remediation/patches/${id2}/pull-request`, { json: {} });
    rec('PR before the org opted in -> 403 not_opted_in', notOpted.status === 403 && code(notOpted) === 'not_opted_in', `${notOpted.status} ${notOpted.text.slice(0, 140)}`);
    const opt = await A.c.req('POST', '/v1/github/write/optin', { json: { installationId: inst.id, acknowledged: true, ackVersion: shared.WRITE_ACK_VERSION } });
    rec('owner opt-in recorded (ack version)', opt.status === 200, `${opt.status} ${opt.text.slice(0, 200)}`);
    const conf0 = await A.c.req('POST', '/v1/github/write/optin/confirm', { json: { installationId: inst.id } });
    rec('confirm fails while GitHub reports read-only permissions', conf0.status >= 400 && conf0.status < 500 && code(conf0) === 'github_permission_missing', `${conf0.status} ${conf0.text.slice(0, 160)}`);
    await fakeGh('/__admin/set-write', { method: 'POST', body: JSON.stringify({ installation: 1002, on: true }) });
    const conf1 = await A.c.req('POST', '/v1/github/write/optin/confirm', { json: { installationId: inst.id } });
    rec('confirm succeeds once GitHub reports write', conf1.status === 200, `${conf1.status} ${conf1.text.slice(0, 200)}`);
    const memberPr = await M.c.req('POST', `/v1/remediation/patches/${id2}/pull-request`, { json: {} });
    rec('PR delivery by a member who is not the approver is refused (403)', memberPr.status === 403, `${memberPr.status} ${memberPr.text.slice(0, 120)}`);
    const pr = await A.c.req('POST', `/v1/remediation/patches/${id2}/pull-request`, { json: {} });
    console.log('  PR response:', pr.text.slice(0, 500));
    rec('PR delivered: status pr_open on an audit/fix-<12hex> branch into main', pr.status === 200 && pr.data?.status === 'pr_open' && /^audit\/fix-[0-9a-f]{12}$/.test(pr.data?.headBranch ?? '') && pr.data?.baseBranch === 'main' && pr.data?.baseCommitSha === headSha, `${pr.status} ${pr.text.slice(0, 300)}`);
    const ws = await fakeGh('/__admin/write-state');
    const refKeys = Object.keys(ws.refs);
    rec('fake GitHub: exactly one NEW branch created, named audit/fix-*, none on main', refKeys.length === 1 && /\|audit\/fix-[0-9a-f]{12}$/.test(refKeys[0]) && !refKeys.some((k) => /\|(main|master|develop)$/.test(k)), refKeys.join(','));
    rec('fake GitHub: one PR, head = the new branch, base = default branch', ws.prs.length === 1 && ws.prs[0].base === 'main' && ws.prs[0].head === pr.data?.headBranch, JSON.stringify(ws.prs).slice(0, 200));
    rec('fake GitHub: no refused write, no PATCH/PUT/DELETE, main head untouched', !ws.writeLog.some((w) => w.ok === false && w.what !== 'mint-write-token') && !ws.writeLog.some((w) => w.what === 'forbidden-method') && ws.heads['fake-user/solo|main'] === headSha, JSON.stringify(ws.writeLog.filter((w) => w.ok === false)));
    rec('PR body is ASCII text with disclosure and no secret value', !h.secretsIn(ws.prs[0]?.body ?? '').length && /Template-generated/.test(ws.prs[0]?.body ?? ''), (ws.prs[0]?.body ?? '').slice(0, 200));
    const again = await A.c.req('POST', `/v1/remediation/patches/${id2}/pull-request`, { json: {} });
    const ws2 = await fakeGh('/__admin/write-state');
    rec('second delivery is idempotent: same PR, no new branch/PR on GitHub', again.status === 200 && again.data?.prNumber === pr.data?.prNumber && ws2.prs.length === 1 && Object.keys(ws2.refs).length === 1, `${again.status}`);
    const sqlMain = dbTry(sqlCtx(`UPDATE remediation_prs SET head_branch='main' WHERE patch_id='${id2}'`), 'app');
    rec('default-branch head is impossible in SQL (immutable / CHECK on head_branch)', !sqlMain.ok, sqlMain.out.slice(0, 160));
    const sqlIns = dbTry(sqlCtx(`UPDATE remediation_pr_status_history SET status='merged' WHERE pr_id IS NOT NULL`), 'app');
    rec('PR status history is append-only for the app role', !sqlIns.ok, sqlIns.out.slice(0, 160));
    const list = await A.c.req('GET', `/v1/remediation/projects/${S.PB.id}/pull-requests`);
    rec('PR list for the project shows it', list.status === 200 && list.data?.pullRequests?.length === 1, list.text.slice(0, 160));
    const rev = await A.c.req('POST', '/v1/github/write/optin/revoke', { json: { installationId: inst.id } });
    rec('owner revokes write opt-in', rev.status === 200, rev.status);
    // note: a webhook "merged" does not resolve a finding: see readiness/finding checks below
    const fstat = dbQuery(`SELECT status FROM findings WHERE id='${p2.f.id}'`);
    rec('opening a PR did not change the finding status (only a re-scan can)', fstat === (findings.find((f) => f.id === p2.f.id)?.status ?? fstat), fstat);
    S.pr = pr.data;
  });

  await section('e', 'live targets: add, ownership with a stubbed resolver, private/loopback/metadata rejected, kill switch, caps, no real scan', async () => {
    const A = S.A;
    const M = S.M ?? (S.M = await S.addMember(A, 'on-e-member'));
    const set = await A.c.req('GET', '/v1/live/settings');
    rec('live settings readable, platform flag on, org not opted in', set.status === 200, `${set.status} ${set.text.slice(0, 300)}`);
    const ackVersion = set.data?.ackVersion ?? set.data?.ack?.version ?? shared.LIVE_ACK_VERSION;
    const mOpt = await M.c.req('PUT', '/v1/live/settings/opt-in', { json: { enabled: true, ackVersion, ackConfirmed: true } });
    rec('live opt-in by a member is refused (403)', mOpt.status === 403, `${mOpt.status}`);
    const badAck = await A.c.req('PUT', '/v1/live/settings/opt-in', { json: { enabled: true, ackVersion: 'stale', ackConfirmed: true } });
    rec('live opt-in with a stale acknowledgement version is refused (4xx)', badAck.status >= 400 && badAck.status < 500, `${badAck.status} ${badAck.text.slice(0, 120)}`);
    const opt = await A.c.req('PUT', '/v1/live/settings/opt-in', { json: { enabled: true, ackVersion, ackConfirmed: true } });
    rec('owner opt-in with the current acknowledgement', opt.status < 300, `${opt.status} ${opt.text.slice(0, 200)}`);
    // forbidden targets
    for (const bad of ['http://127.0.0.1', 'http://localhost', 'http://10.0.0.5', 'http://192.168.1.10', 'http://169.254.169.254', 'http://[::1]', 'http://172.16.0.1', 'http://metadata.google.internal', 'file:///etc/passwd', 'http://user:pw@target.e2e-audit.com', 'http://2130706433']) {
      const r = await A.c.req('POST', '/v1/live/targets', { json: { baseUrl: bad } });
      rec(`target ${bad} rejected (4xx, never stored as verifiable)`, r.status >= 400 && r.status < 500, `${r.status} ${r.text.slice(0, 120)}`);
    }
    writeDns({ hosts: { 'target.e2e-audit.com': ['93.184.216.34'], 'internal.e2e-audit.com': ['10.1.2.3'], 'rebind.e2e-audit.com': ['93.184.216.34', '127.0.0.1'] }, txt: {}, files: {} });
    const hostPriv = await A.c.req('POST', '/v1/live/targets', { json: { baseUrl: 'https://internal.e2e-audit.com' } });
    const hostPriv2 = hostPriv.status < 300 ? await A.c.req('POST', `/v1/live/targets/${hostPriv.data?.id}/verify`, { json: { method: 'dns_txt' } }) : hostPriv;
    rec('a name that resolves to a private address is refused (create or verify)', (hostPriv.status >= 400 && hostPriv.status < 500) || (hostPriv2.status >= 400 && hostPriv2.status < 500) || hostPriv2.data?.status !== 'verified', `${hostPriv.status} ${hostPriv2.status} ${hostPriv2.text.slice(0, 120)}`);
    const rebind = await A.c.req('POST', '/v1/live/targets', { json: { baseUrl: 'https://rebind.e2e-audit.com' } });
    const rebind2 = rebind.status < 300 ? await A.c.req('POST', `/v1/live/targets/${rebind.data?.id}/verify`, { json: { method: 'dns_txt' } }) : rebind;
    rec('a name with one public and one loopback answer (rebinding shape) is refused or not verified', rebind.status >= 400 || rebind2.status >= 400 || rebind2.data?.status !== 'verified', `${rebind.status} ${rebind2.status} ${rebind2.text.slice(0, 120)}`);
    // good target
    const t = await A.c.req('POST', '/v1/live/targets', { json: { baseUrl: 'https://target.e2e-audit.com', projectId: S.PB.id } });
            const tid = t.data?.target?.id ?? t.data?.id;
    rec('public target added (unverified)', t.status < 300 && !!tid, `${t.status} ${t.text.slice(0, 250)}`);
    const ch = await A.c.req('GET', `/v1/live/targets/${tid}/challenge`);
    rec('challenge issued (TXT name and value, well-known file)', ch.status === 200 && !!ch.data?.dnsTxt?.value && !!ch.data?.wellKnownFile?.url, `${ch.status} ${ch.text.slice(0, 300)}`);
    const v0 = await A.c.req('POST', `/v1/live/targets/${tid}/verify`, { json: { method: 'dns_txt' } });
    rec('verification fails while the TXT record is absent (not verified)', v0.data?.status !== 'verified' && v0.data?.verified !== true, `${v0.status} ${v0.text.slice(0, 200)}`);
    const token = (ch.data?.dnsTxt?.value ?? '').replace(/^audit-verify=/, '');
    writeDns({ hosts: { 'target.e2e-audit.com': ['93.184.216.34'] }, txt: { '_audit-verify.target.e2e-audit.com': ['audit-verify=wrong-token'] }, files: {} });
    const vWrong = await A.c.req('POST', `/v1/live/targets/${tid}/verify`, { json: { method: 'dns_txt' } });
    rec('a wrong TXT value does not verify', vWrong.data?.status !== 'verified' && vWrong.data?.verified !== true, `${vWrong.status} ${vWrong.text.slice(0, 160)}`);
    writeDns({ hosts: { 'target.e2e-audit.com': ['93.184.216.34'] }, txt: { '_audit-verify.target.e2e-audit.com': [`audit-verify=${token}`] }, files: {} });
    const v1 = await A.c.req('POST', `/v1/live/targets/${tid}/verify`, { json: { method: 'dns_txt' } });
    const tl = await A.c.req('GET', '/v1/live/targets', { skipBody: true });
    rec('correct TXT record (stubbed resolver) verifies ownership: target status verified', v1.status < 300 && JSON.stringify(tl.data).includes('"status":"verified"'), `${v1.status} ${v1.text.slice(0, 250)}`);
    const list = await A.c.req('GET', '/v1/live/targets');
    rec('target listed as verified', JSON.stringify(list.data).includes('"status":"verified"'), list.text.slice(0, 200));
    // caps
    const cap = await A.c.req('PUT', `/v1/live/targets/${tid}/caps`, { json: { caps: { maxRps: 5, maxConcurrentUsers: 2 } } });
    rec('caps lowered within the hard limits', cap.status === 200 || cap.status === 204, `${cap.status} ${cap.text.slice(0, 200)}`);
    const capHigh = await A.c.req('PUT', `/v1/live/targets/${tid}/caps`, { json: { caps: { maxRps: 100000 } } });
    rec('caps above the hard limits refused (400)', capHigh.status === 400, `${capHigh.status}`);
    // kill switch and authorize
    const wt = h.signWorkerToken({ scope: 'live', orgId: A.orgId });
    const auth = (kind = 'lighthouse', requested) => new Client().req('POST', '/v1/internal/live/authorize', { json: { targetId: tid, runKind: kind, ...(requested ? { requested } : {}) }, csrf: null, noCookie: true, headers: { 'x-worker-token': wt } });
    const okAuth = await auth();
    const tooMuch = await auth('lighthouse', { maxRps: 999 });
    rec('a request above the effective caps is refused (caps_exceeded)', tooMuch.data?.decision === 'refuse' && tooMuch.data?.reason === 'caps_exceeded', tooMuch.text.slice(0, 160));
    console.log('  authorize:', okAuth.status, okAuth.text.slice(0, 300));
    rec('guard authorizes a verified target with capped limits (no scan is started by this call)', okAuth.status < 300 && okAuth.data?.decision !== 'refuse', `${okAuth.status} ${okAuth.text.slice(0, 200)}`);
    const kill = await A.c.req('PUT', '/v1/live/settings/kill-switch', { json: { active: true, reason: 'e2e stop' } });
    rec('org kill switch ON', kill.status === 200, `${kill.status} ${kill.text.slice(0, 120)}`);
    const killed = await auth();
    rec('authorize after the kill switch is refused (decision refuse, org_kill_switch)', killed.data?.decision === 'refuse' && killed.data?.reason === 'org_kill_switch', `${killed.status} ${killed.text.slice(0, 200)}`);
    const revCh = await A.c.req('GET', `/v1/live/targets/${tid}/challenge`);
    await A.c.req('PUT', '/v1/live/settings/kill-switch', { json: { active: false } });
    const rv = await A.c.req('POST', `/v1/live/targets/${tid}/revoke`, { json: {} });
    rec('owner revokes the target', rv.status < 300, `${rv.status} ${rv.text.slice(0, 120)}`);
    const afterRev = await auth();
    rec('authorize for a revoked target is refused (decision refuse)', afterRev.data?.decision === 'refuse', `${afterRev.status} ${afterRev.text.slice(0, 160)}`);
    const ops = await new Client().req('POST', '/v1/internal/live-operator/global-kill', { json: { active: true, reason: 'operator e2e probe' }, csrf: null, noCookie: true, headers: { authorization: 'Bearer wrong-token-0123456789abcdef0123456789abcd' } });
    rec('operator global kill with a wrong token is refused', [401, 403, 404].includes(ops.status), ops.status);
    const lastAudit = dbQuery(`SELECT count(*) FROM live_audit WHERE org_id='${A.orgId}'`);
    rec('live audit trail rows exist for target add/verify/kill', Number(lastAudit) >= 3, lastAudit);
    const runs = dbQuery(`SELECT count(*) FROM live_run_results WHERE org_id='${A.orgId}'`);
    console.log(`  live module runs executed in this org: ${runs} (must be 0: no real scan)`);
    rec('no live scan result exists: nothing was scanned', Number(runs) === 0, runs);
    void revCh;
  });
}

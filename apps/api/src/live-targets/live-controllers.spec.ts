import { NotFoundException } from '@nestjs/common';
import { LiveScanDisabledException, LiveScanEnabledGuard, LIVE_SCAN_DISABLED_CODE } from './live-scan-enabled.guard';
import { LiveOperatorController } from './live-internal.controller';
import { isEnvKillActive, isLiveScanEnabled } from './live-targets.config';
import { withLiveEnv } from './test-support';

const env = withLiveEnv();
afterEach(() => {
  env.restore();
  delete process.env.LIVE_OPERATOR_TOKEN;
});

describe('feature flag parsing (default OFF)', () => {
  it('is on only for the exact string "true"', () => {
    expect(isLiveScanEnabled({})).toBe(false);
    for (const v of ['false', 'TRUE', '1', 'yes', ' true', '']) expect(isLiveScanEnabled({ FEATURE_LIVE_SCAN_ENABLED: v })).toBe(false);
    expect(isLiveScanEnabled({ FEATURE_LIVE_SCAN_ENABLED: 'true' })).toBe(true);
  });

  it('the env kill lever is on for anything that is not empty/false (fail closed)', () => {
    expect(isEnvKillActive({})).toBe(false);
    expect(isEnvKillActive({ LIVE_SCAN_GLOBAL_KILL: 'false' })).toBe(false);
    expect(isEnvKillActive({ LIVE_SCAN_GLOBAL_KILL: 'true' })).toBe(true);
    expect(isEnvKillActive({ LIVE_SCAN_GLOBAL_KILL: '1' })).toBe(true);
  });
});

describe('LiveScanEnabledGuard', () => {
  it('answers 503 live_scan_disabled while the flag is off and passes when on', () => {
    delete process.env.FEATURE_LIVE_SCAN_ENABLED;
    let err: unknown;
    try {
      new LiveScanEnabledGuard().canActivate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(LiveScanDisabledException);
    expect((err as LiveScanDisabledException).getStatus()).toBe(503);
    expect((err as LiveScanDisabledException).getResponse()).toMatchObject({ code: LIVE_SCAN_DISABLED_CODE });
    env.enable();
    expect(new LiveScanEnabledGuard().canActivate()).toBe(true);
  });
});

describe('LiveOperatorController (global kill)', () => {
  const kill = { setGlobalKill: jest.fn().mockResolvedValue({ killedLeases: 3 }) };
  const ctl = new LiveOperatorController(kill as never);
  const body = { active: true, reason: 'incident drill' };
  const TOKEN = 'T'.repeat(40); // obviously fake

  beforeEach(() => kill.setGlobalKill.mockClear());

  it('does not exist (404) when LIVE_OPERATOR_TOKEN is unset or too short', async () => {
    await expect(ctl.globalKill(TOKEN, body)).rejects.toBeInstanceOf(NotFoundException);
    process.env.LIVE_OPERATOR_TOKEN = 'short';
    await expect(ctl.globalKill('short', body)).rejects.toBeInstanceOf(NotFoundException);
    expect(kill.setGlobalKill).not.toHaveBeenCalled();
  });

  it('404 for a wrong or missing token (no oracle), works with the right one', async () => {
    process.env.LIVE_OPERATOR_TOKEN = TOKEN;
    await expect(ctl.globalKill('X'.repeat(40), body)).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctl.globalKill(undefined, body)).rejects.toBeInstanceOf(NotFoundException);
    expect(kill.setGlobalKill).not.toHaveBeenCalled();
    await expect(ctl.globalKill(TOKEN, body)).resolves.toEqual({ killedLeases: 3 });
    expect(kill.setGlobalKill).toHaveBeenCalledWith('operator', true, 'incident drill');
  });

  it('validates the body (a reason is required)', async () => {
    process.env.LIVE_OPERATOR_TOKEN = TOKEN;
    await expect(ctl.globalKill(TOKEN, { active: true })).rejects.toThrow(/Invalid request/);
  });
});

import { AiEnabledGuard } from './ai-enabled.guard';
import { AiDisabledException, LlmGatewayError } from './llm.errors';

describe('AiEnabledGuard (FEATURE_AI_ENABLED)', () => {
  const saved = process.env.FEATURE_AI_ENABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.FEATURE_AI_ENABLED;
    else process.env.FEATURE_AI_ENABLED = saved;
  });

  it.each([undefined, '', 'false', '0', 'TRUE', 'yes'])('answers 503 ai_disabled when the flag is %p', (v) => {
    if (v === undefined) delete process.env.FEATURE_AI_ENABLED;
    else process.env.FEATURE_AI_ENABLED = v;
    let err: unknown;
    try {
      new AiEnabledGuard().canActivate();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AiDisabledException);
    expect((err as LlmGatewayError).getStatus()).toBe(503);
    expect((err as LlmGatewayError).getResponse()).toEqual({ code: 'ai_disabled', message: 'AI features are switched off' });
  });

  it('lets requests through only when the flag is exactly true', () => {
    process.env.FEATURE_AI_ENABLED = 'true';
    expect(new AiEnabledGuard().canActivate()).toBe(true);
  });
});

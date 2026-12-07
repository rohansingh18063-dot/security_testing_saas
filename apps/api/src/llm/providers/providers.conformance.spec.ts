import { AnthropicProvider } from './anthropic.provider';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';
import { SelfHostedProvider } from './self-hosted.provider';
import { testConfig } from '../testing/fixtures';
import { runProviderConformance } from '../testing/provider-conformance';

// Scripted replies below are the author's reading of each documented format (TODO(pin on first install): replace with recorded real replies).
const cfg = testConfig();
const byId = (id: string) => cfg.providers.find((p) => p.id === id)!;

runProviderConformance({
  name: 'anthropic',
  make: (http) => new AnthropicProvider(byId('vendor-zdr'), http),
  success: (text, u) => ({ body: JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: u.input, output_tokens: u.output } }) }),
  refusal: () => ({ body: JSON.stringify({ content: [], stop_reason: 'refusal', usage: { input_tokens: 1, output_tokens: 0 } }) }),
  malformed: () => ({ body: 'not json at all' }),
  withoutUsage: (text) => ({ body: JSON.stringify({ content: [{ type: 'text', text }] }) }),
  estimatesUsage: false,
  keyless: false,
});

const openAiBody = (text: string, usage?: { prompt_tokens: number; completion_tokens: number }) =>
  JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], ...(usage ? { usage } : {}) });

runProviderConformance({
  name: 'openai-compatible',
  make: (http) => new OpenAiCompatibleProvider(byId('vendor-std'), http),
  success: (text, u) => ({ body: openAiBody(text, { prompt_tokens: u.input, completion_tokens: u.output }) }),
  refusal: () => ({ body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, refusal: 'no' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 0 } }) }),
  malformed: () => ({ body: '<html>gateway error</html>' }),
  withoutUsage: (text) => ({ body: openAiBody(text) }),
  estimatesUsage: false,
  keyless: false,
});

runProviderConformance({
  name: 'self-hosted',
  make: (http) => new SelfHostedProvider(byId('local-llm'), http),
  success: (text, u) => ({ body: openAiBody(text, { prompt_tokens: u.input, completion_tokens: u.output }) }),
  refusal: () => ({ body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 0 } }) }),
  malformed: () => ({ body: 'upstream connect error' }),
  withoutUsage: (text) => ({ body: openAiBody(text) }),
  estimatesUsage: true,
  keyless: true,
});

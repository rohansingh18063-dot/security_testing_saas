import Anthropic from '@anthropic-ai/sdk';

const KEY = 'fixture-not-a-real-llm-key-0003';
export const client = new Anthropic({ apiKey: KEY });

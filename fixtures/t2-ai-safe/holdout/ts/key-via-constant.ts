import Anthropic from '@anthropic-ai/sdk';

const KEY = process.env.ANTHROPIC_API_KEY;
export const client = new Anthropic({ apiKey: KEY });

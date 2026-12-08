// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-ai-security-b4.yml. Fake data only. Each annotation applies to the line below it.
const { z } = require('zod');
const Shape = z.object({ id: z.string() });

async function unchecked(client, q) {
  const out = await client.messages.create({ model: 'm', max_tokens: 50, messages: [{ role: 'user', content: q }] });
  // ruleid: t2-ai-output-no-validation
  return JSON.parse(out.content[0].text);
}

async function checked(client, q) {
  const out = await client.messages.create({ model: 'm', max_tokens: 50, messages: [{ role: 'user', content: q }] });
  // ok: t2-ai-output-no-validation
  return Shape.parse(JSON.parse(out.content[0].text));
}

function notLlm(text) {
  // ok: t2-ai-output-no-validation
  return JSON.parse(text);
}

// ruleid: t2-ai-hardcoded-llm-key
const a = new OpenAI({ apiKey: 'placeholder-llm-key-for-test' });
const KEY = 'placeholder-llm-key-for-test-2';
// ruleid: t2-ai-hardcoded-llm-key
const b = new Anthropic({ apiKey: KEY });
// ok: t2-ai-hardcoded-llm-key
const c = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
// ok: t2-ai-hardcoded-llm-key
const d = new Widget({ apiKey: 'not-an-llm-sdk' });

async function search(store, q, tenant) {
  // ruleid: t2-ai-rag-no-access-filter
  const open = await store.similaritySearch(q, 3);
  // ok: t2-ai-rag-no-access-filter
  const scoped = await store.similaritySearch(q, 3, { tenantId: tenant });
  return [open, scoped];
}

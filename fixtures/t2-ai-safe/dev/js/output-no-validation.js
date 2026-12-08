const OpenAI = require('openai');
const { z } = require('zod');
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const Order = z.object({ sku: z.string(), qty: z.number().int().max(100) });

async function extractOrder(text) {
  const out = await client.chat.completions.create({ model: 'gpt-4o-mini', max_tokens: 300, messages: [{ role: 'user', content: text }] });
  const order = Order.parse(JSON.parse(out.choices[0].message.content));
  return order;
}

module.exports = { extractOrder };

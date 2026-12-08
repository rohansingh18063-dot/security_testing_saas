const OpenAI = require('openai');
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const OPS = { add: (a, b) => a + b, sub: (a, b) => a - b };

async function calc(question) {
  const out = await client.chat.completions.create({ model: 'gpt-4o-mini', max_tokens: 100, messages: [{ role: 'user', content: question }] });
  const { op, a, b } = JSON.parse(out.choices[0].message.content);
  return OPS[op] ? OPS[op](Number(a), Number(b)) : null;
}

module.exports = { calc };

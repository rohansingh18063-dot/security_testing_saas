const OpenAI = require('openai');
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

async function calc(question) {
  const out = await client.chat.completions.create({ model: 'gpt-4o-mini', max_tokens: 100, messages: [{ role: 'user', content: question }] });
  const expr = out.choices[0].message.content;
  return eval(expr);
}

module.exports = { calc };

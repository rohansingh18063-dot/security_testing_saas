const OpenAI = require('openai');
const DOMPurify = require('dompurify');
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

async function render(el, prompt) {
  const out = await client.chat.completions.create({ model: 'gpt-4o-mini', max_tokens: 300, messages: [{ role: 'user', content: prompt }] });
  el.innerHTML = DOMPurify.sanitize(out.choices[0].message.content);
}

module.exports = { render };

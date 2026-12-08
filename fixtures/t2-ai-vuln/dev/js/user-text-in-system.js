const OpenAI = require('openai');
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

async function ask(req, res) {
  const out = await client.chat.completions.create({
    model: 'gpt-4o-mini',
    max_tokens: 400,
    messages: [{ role: 'system', content: `You are a support bot. Persona: ${req.body.persona}` }],
  });
  res.json({ text: out.choices[0].message.content });
}

module.exports = { ask };

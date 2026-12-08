const Anthropic = require('@anthropic-ai/sdk');
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function explain(req, res) {
  const { topic } = req.body;
  const system = 'Only answer questions about the product catalogue.';
  const msg = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 500,
    system,
    messages: [{ role: 'user', content: 'Explain: ' + topic }],
  });
  res.json(msg.content);
}

module.exports = { explain };

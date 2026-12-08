const { exec } = require('child_process');
const Anthropic = require('@anthropic-ai/sdk');
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function runSuggested(task) {
  const msg = await client.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 200, messages: [{ role: 'user', content: task }] });
  const cmd = msg.content[0].text;
  exec(cmd);
}

module.exports = { runSuggested };

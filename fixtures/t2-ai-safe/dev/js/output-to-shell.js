const { execFile } = require('child_process');
const Anthropic = require('@anthropic-ai/sdk');
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const COMMANDS = { disk: ['df', '-h'], uptime: ['uptime'] };

async function runSuggested(task) {
  const msg = await client.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 200, messages: [{ role: 'user', content: task }] });
  const key = msg.content[0].text.trim();
  if (COMMANDS[key]) execFile(COMMANDS[key][0], COMMANDS[key].slice(1));
}

module.exports = { runSuggested };

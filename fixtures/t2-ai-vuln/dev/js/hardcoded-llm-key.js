const OpenAI = require('openai');

const client = new OpenAI({ apiKey: 'fixture-not-a-real-llm-key-0001' });

module.exports = { client };

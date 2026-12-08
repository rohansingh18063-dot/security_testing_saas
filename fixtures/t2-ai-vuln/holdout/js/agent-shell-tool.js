const { AgentExecutor } = require('langchain/agents');
const { ShellTool } = require('langchain/tools');

function build(agent) {
  return new AgentExecutor({ agent, tools: [new ShellTool()] });
}

module.exports = { build };

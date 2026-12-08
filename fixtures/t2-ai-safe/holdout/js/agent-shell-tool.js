const { AgentExecutor } = require('langchain/agents');
const { Calculator } = require('langchain/tools/calculator');

function build(agent) {
  return new AgentExecutor({ agent, tools: [new Calculator()], maxIterations: 5 });
}

module.exports = { build };

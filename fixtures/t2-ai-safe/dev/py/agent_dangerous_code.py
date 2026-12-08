from langchain.agents import AgentExecutor


def build(agent, lookup_tool):
    return AgentExecutor(agent=agent, tools=[lookup_tool], max_iterations=5)

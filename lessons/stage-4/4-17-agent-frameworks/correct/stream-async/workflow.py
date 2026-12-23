"""用 LangGraph 调度模型和工具。"""

import asyncio
from typing import cast

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langsmith import tracing_context
from support import Model, State, Tool, call_model, call_tool, guard, initial_state


# region build_graph
def build_graph(model: Model, lookup: Tool) -> CompiledStateGraph[State, None, State, State]:
    graph: StateGraph[State, None, State, State] = StateGraph(State)
    graph.add_node("guard", guard)
    graph.add_node("model", lambda state: call_model(state, model))
    graph.add_node("tool", lambda state: call_tool(state, lookup))
    graph.add_edge(START, "guard")
    graph.add_conditional_edges(
        "guard",
        lambda state: state["status"],
        {"running": "model", "budget": END},
    )
    graph.add_conditional_edges(
        "model",
        lambda state: state["status"],
        {"running": "tool", "done": END},
    )
    graph.add_conditional_edges(
        "tool",
        lambda state: state["status"],
        {"running": "guard", "tool_error": END},
    )
    return graph.compile()


# endregion build_graph


# region run_graph
def run_graph(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    async def play() -> State:
        graph = build_graph(model, lookup)
        config: RunnableConfig = {"recursion_limit": 10 + 4 * max_rounds}
        state = initial_state(request, max_rounds)
        async for update in graph.astream(state, config, stream_mode="values"):
            state = cast(State, update)
        return state

    with tracing_context(enabled=False):
        return asyncio.run(play())


# endregion run_graph

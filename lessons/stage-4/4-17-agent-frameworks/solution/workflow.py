"""用 LangGraph 调度模型和工具。"""

# #region imports
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langsmith import tracing_context
from support import Model, State, Tool, call_model, call_tool, guard, initial_state

# #endregion imports


# #region build_graph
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


# #endregion build_graph


# #region run_graph
def run_graph(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    state = initial_state(request, max_rounds)
    with tracing_context(enabled=False, parent=False):
        graph = build_graph(model, lookup)
        output = graph.invoke(state, {"recursion_limit": 3 * max_rounds + 3}, version="v2")
    return output.value


# #endregion run_graph

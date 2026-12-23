"""用 LangGraph 调度模型和工具。"""

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Command
from langsmith import tracing_context
from support import Model, State, Tool, call_model, call_tool, guard, initial_state


# region build_graph
def build_graph(model: Model, lookup: Tool) -> CompiledStateGraph[State, None, State, State]:
    def think(state: State) -> Command[str]:
        checked = guard(state)
        if checked["status"] == "budget":
            return Command(update=checked, goto=END)
        answered = call_model(state, model)
        return Command(update=answered, goto=END if answered["status"] == "done" else "act")

    def act(state: State) -> Command[str]:
        done = call_tool(state, lookup)
        return Command(update=done, goto=END if done["status"] == "tool_error" else "think")

    graph: StateGraph[State, None, State, State] = StateGraph(State)
    graph.add_node("think", think, destinations=("act", END))
    graph.add_node("act", act, destinations=("think", END))
    graph.add_edge(START, "think")
    return graph.compile()


# endregion build_graph


# region run_graph
def run_graph(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    state = initial_state(request, max_rounds)
    with tracing_context(enabled=False, parent=False):
        graph = build_graph(model, lookup)
        output = graph.invoke(state, {"recursion_limit": 3 * max_rounds + 3}, version="v2")
    return output.value


# endregion run_graph

"""用 LangGraph 调度模型和工具。"""

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langsmith import tracing_context
from support import Model, State, Tool, initial_state


def build_graph(model: Model, lookup: Tool) -> CompiledStateGraph[State, None, State, State]:
    graph: StateGraph[State, None, State, State] = StateGraph(State)
    graph.add_edge(START, END)
    return graph.compile()


def run_graph(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    with tracing_context(enabled=False, parent=False):
        return (
            build_graph(model, lookup)
            .invoke(initial_state(request, max_rounds), version="v2")
            .value
        )

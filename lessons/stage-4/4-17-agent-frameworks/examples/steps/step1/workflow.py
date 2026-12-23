"""用 LangGraph 调度模型和工具。"""

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langsmith import tracing_context
from support import Model, State, Tool, call_model, call_tool, guard, initial_state


# region build_graph
def build_graph(model: Model, lookup: Tool) -> CompiledStateGraph[State, None, State, State]:
    graph: StateGraph[State, None, State, State] = StateGraph(State)
    graph.add_edge(START, END)  # TODO 第 2 步
    return graph.compile()


# endregion build_graph


# region run_graph
def run_graph(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    return initial_state(request, max_rounds)  # TODO 第 2 步


# endregion run_graph

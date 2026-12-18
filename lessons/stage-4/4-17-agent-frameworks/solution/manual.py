"""用 Python 控制流调度模型和工具。"""

# #region manual
from support import Model, State, Tool, call_model, call_tool, guard, initial_state


def run_manual(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    state = initial_state(request, max_rounds)
    while state["status"] == "running":
        state = guard(state)
        if state["status"] == "budget":
            break
        state = call_model(state, model)
        if state["status"] == "running":
            state = call_tool(state, lookup)
    return state


# #endregion manual

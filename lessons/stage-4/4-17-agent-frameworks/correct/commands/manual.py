"""用 Python 控制流调度模型和工具。"""

from support import Model, State, Tool, call_model, call_tool, guard, initial_state


# region manual
def run_manual(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    state = initial_state(request, max_rounds)
    for _ in range(max_rounds):
        state = call_model(state, model)
        if state["status"] == "done":
            return state
        state = call_tool(state, lookup)
        if state["status"] == "tool_error":
            return state
    return guard(state)


# endregion manual

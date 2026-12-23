"""用 Python 控制流调度模型和工具。"""

from support import Model, State, Tool, call_model, call_tool, guard, initial_state


# region manual
def run_manual(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    return initial_state(request, max_rounds)  # TODO 第 1 步


# endregion manual

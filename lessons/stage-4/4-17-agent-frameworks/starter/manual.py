"""用 Python 控制流调度模型和工具。"""

from support import Model, State, Tool, initial_state


def run_manual(request: str, model: Model, lookup: Tool, *, max_rounds: int = 3) -> State:
    return initial_state(request, max_rounds)

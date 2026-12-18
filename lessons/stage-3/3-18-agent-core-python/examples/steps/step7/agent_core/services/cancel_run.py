from functools import partial

from agent_core.app import Core
from agent_core.clock import now
from agent_core.store.outcomes import Cancelled
from agent_core.store.runs import Run, find_run, get_run, is_terminal
from agent_core.store.tool_calls import close_unfinished_tool_calls
from agent_core.web.errors import not_found


# region 取消任务
def cancel_run(core: Core, owner: str, run_id: str) -> Run:
    """先写终态，再取消执行器的协程：终态写成功的那一刻任务就算取消了，
    执行器之后想再写事件都会被拒绝，不会出现「取消后又冒出新事件」。

    已结束的任务什么都不做，返回当前状态，所以重复取消是安全的。
    """
    run = find_run(core.db, run_id, owner)
    if run is None:
        raise not_found("任务")
    if is_terminal(run.status):
        return run

    # 还在等待确认或执行中的工具调用一起收尾，和任务的终态在同一个事务里提交
    close_tool_calls = partial(close_unfinished_tool_calls, core.db, run_id, "run_cancelled", now())
    core.events.finish(run_id, Cancelled(), close_tool_calls)
    core.active_runs.cancel(run_id)
    return get_run(core.db, run_id)


# endregion 取消任务

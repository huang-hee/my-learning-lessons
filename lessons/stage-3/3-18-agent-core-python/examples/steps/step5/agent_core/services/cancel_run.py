from agent_core.app import Core
from agent_core.store.runs import Run
from agent_core.todo import unfinished


# region 取消任务
def cancel_run(core: Core, owner: str, run_id: str) -> Run:
    """先写终态，再取消执行器的协程：终态写成功的那一刻任务就算取消了，
    执行器之后想再写事件都会被拒绝，不会出现「取消后又冒出新事件」。

    已结束的任务什么都不做，返回当前状态，所以重复取消是安全的。
    """
    raise unfinished(6, "services/cancel_run.py 的 cancel_run")


# endregion 取消任务

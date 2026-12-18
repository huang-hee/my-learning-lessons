from functools import partial

from agent_core.clock import now
from agent_core.db.transaction import Database
from agent_core.events.run_events import RunEvents
from agent_core.store.outcomes import Failed, RunError
from agent_core.store.runs import list_unfinished_run_ids
from agent_core.store.tool_calls import close_unfinished_tool_calls

RESTARTED = RunError("server_restarted", "服务在任务结束前重启，任务已中止")


# region 启动时处理未结束的任务
def recover_unfinished_runs(db: Database, events: RunEvents) -> int:
    """上次退出时还没结束的任务，执行进度只在当时的内存里，已经无法继续。

    统一标记为失败并写入 run.failed，客户端重连事件流时能看到明确的结局。
    必须在独占数据文件之后、处理任何请求之前调用（见 main.py）。
    """
    run_ids = list_unfinished_run_ids(db)
    for run_id in run_ids:
        # 等待确认、执行到一半的工具调用也一起收尾，和任务的终态在同一个事务里提交。
        # 用 partial 而不是在循环里写 lambda：lambda 引用的 run_id 是循环变量，调用时才取值
        close_tool_calls = partial(
            close_unfinished_tool_calls, db, run_id, "server_restarted", now()
        )
        events.finish(run_id, Failed(RESTARTED), close_tool_calls)
    return len(run_ids)


# endregion 启动时处理未结束的任务

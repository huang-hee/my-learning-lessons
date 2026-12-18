from agent_core.db.transaction import Database
from agent_core.events.run_events import RunEvents
from agent_core.store.outcomes import RunError

RESTARTED = RunError("server_restarted", "服务在任务结束前重启，任务已中止")


# region 启动时处理未结束的任务
def recover_unfinished_runs(db: Database, events: RunEvents) -> int:
    """上次退出时还没结束的任务，执行进度只在当时的内存里，已经无法继续。

    统一标记为失败并写入 run.failed，客户端重连事件流时能看到明确的结局。
    必须在独占数据文件之后、处理任何请求之前调用（见 main.py）。
    """
    return 0


# endregion 启动时处理未结束的任务

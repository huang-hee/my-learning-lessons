import re

from agent_core.store.runs import Run

DIGITS = re.compile(r"[0-9]+")


# region 续传游标
def resolve_cursor(last_event_id: str | None, after: str | None, run: Run) -> int | None:
    """决定从哪个序号之后开始推送；返回 None 表示任务已结束、也没有更多事件，应当返回 204。

    请求头 Last-Event-ID 优先：浏览器和大多数 SSE 客户端重连时自动带它，
    而 after 是首次连接时写在地址里的，重连时地址不变，不能反映最新进度。
    """
    return 0


# endregion 续传游标

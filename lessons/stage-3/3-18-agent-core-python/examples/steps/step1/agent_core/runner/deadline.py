import asyncio
import logging
from collections.abc import Coroutine
from typing import Any

logger = logging.getLogger(__name__)


class ToolTimedOut(Exception):
    """不直接用内置的 TimeoutError：工具自己的代码也可能抛出它（比如工具内部的网络请求超时），
    那应当算工具出错，不能和「超过 TOOL_TIMEOUT_MS」混在一起。"""


# region 限时等待
async def wait_at_most[T](work: Coroutine[Any, Any, T], seconds: float) -> T:
    """最多等 seconds 秒。到时间就结束等待，不依赖工具自己响应取消。

    工具放进单独的任务里跑：到时间（或者整个任务被取消）时取消它，但不等它真的停下，
    不响应取消的工具也挡不住这里。asyncio.timeout 做不到这一点：它取消之后要等被取消的代码退出。
    """
    task = asyncio.create_task(work)
    try:
        done, _ = await asyncio.wait({task}, timeout=seconds)
    finally:
        if not task.done():
            task.cancel()
            abandon(task)
    if not done:
        raise ToolTimedOut
    return task.result()


ABANDONED: set[asyncio.Task[Any]] = set()
"""被放弃、还没停下的工具任务。留着引用，免得它们执行到一半被回收；停下后自己移走。"""


def abandon(task: asyncio.Task[Any]) -> None:
    def forget(done: asyncio.Task[Any]) -> None:
        ABANDONED.discard(done)
        if not done.cancelled() and (error := done.exception()) is not None:
            logger.warning("已放弃的工具任务后来出错：%r", error)

    ABANDONED.add(task)
    task.add_done_callback(forget)


# endregion 限时等待

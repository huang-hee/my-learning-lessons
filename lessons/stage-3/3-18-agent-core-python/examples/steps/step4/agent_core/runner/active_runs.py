import asyncio
import logging
from collections.abc import Coroutine
from dataclasses import dataclass
from typing import Any

from agent_core.store.tool_calls import Decision

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class ApprovalDecision:
    decision: Decision
    arguments: dict[str, object]


@dataclass(frozen=True, slots=True)
class PendingApproval:
    call_id: str
    future: asyncio.Future[ApprovalDecision]


# region 正在执行的任务
class ActiveRuns:
    """记录本进程里正在执行的任务：每个任务一个 asyncio.Task，取消就是 task.cancel()。

    这些只存在内存里；进程重启后，启动时会把没结束的任务统一标记为 server_restarted。

    为什么不用 asyncio.TaskGroup：TaskGroup 里任何一个任务抛出异常，会取消组里所有其他任务，
    适合「一起成功或一起失败」的一组子任务；这里的任务彼此独立，一个出错不能连累别的会话。
    """

    def __init__(self) -> None:
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._approvals: dict[str, PendingApproval] = {}

    def start(self, run_id: str, work: Coroutine[Any, Any, None]) -> None:
        """在后台执行 work，不等它结束。

        事件循环只保留任务的弱引用：create_task 的返回值没人引用时，任务可能执行到一半就被回收。
        所以这里把任务存进字典，结束时再删掉；结束回调还负责把没人接的异常记进日志。
        """
        task = asyncio.create_task(work, name=f"run {run_id}")
        self._tasks[run_id] = task
        task.add_done_callback(lambda done: self._finished(run_id, done))

    def _finished(self, run_id: str, task: asyncio.Task[None]) -> None:
        if self._tasks.get(run_id) is task:
            del self._tasks[run_id]
        if not task.cancelled() and (error := task.exception()) is not None:
            logger.error("任务 %s 执行出错", run_id, exc_info=error)

    def running_ids(self) -> list[str]:
        return list(self._tasks)

    def cancel(self, run_id: str) -> None:
        """取消从任务当前停着的 await 处开始。

        模型请求、工具、等待确认都会立即收到 CancelledError。
        """
        task = self._tasks.get(run_id)
        if task is not None:
            task.cancel()

    async def cancel_all(self, wait_seconds: float = 2.0) -> None:
        """退出时调用：取消所有任务，等它们收尾。等待有上限，不响应取消的代码不会卡住退出。"""
        tasks = list(self._tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.wait(tasks, timeout=wait_seconds)

    # region 等待确认
    async def wait_for_approval(self, run_id: str, call_id: str) -> ApprovalDecision:
        """等待用户对某个工具调用的决定；任务被取消时以 CancelledError 结束等待。

        登记发生在第一次真正挂起之前：调用方 await 这个协程时，执行到 `await future` 之前不会让出，
        所以确认请求不可能在「已写入 tool.approval_required」和「已登记」之间插进来。
        """
        future: asyncio.Future[ApprovalDecision] = asyncio.get_running_loop().create_future()
        self._approvals[run_id] = PendingApproval(call_id, future)
        try:
            return await future
        finally:
            del self._approvals[run_id]

    def is_waiting_for(self, run_id: str, call_id: str) -> bool:
        pending = self._approvals.get(run_id)
        return pending is not None and pending.call_id == call_id

    def deliver_approval(self, run_id: str, call_id: str, decision: ApprovalDecision) -> bool:
        """把决定交给正在等待的执行器；没有在等这个调用时返回 False。"""
        pending = self._approvals.get(run_id)
        if pending is None or pending.call_id != call_id or pending.future.done():
            return False
        pending.future.set_result(decision)
        return True

    # endregion 等待确认


# endregion 正在执行的任务

from collections.abc import Callable

from agent_core.clock import now
from agent_core.db.transaction import Database, transaction
from agent_core.events.event_bus import EventBus
from agent_core.store.events import EventType, RunEvent, insert_event
from agent_core.store.outcomes import (
    Cancelled,
    Completed,
    Failed,
    RunOutcome,
    run_error_json,
)
from agent_core.store.runs import change_status, finish_run, get_run, is_terminal


class RunEvents:
    """任务事件的唯一写入口。所有事件都经过这里，保证两件事：

    1. 先落库再推送：事务提交之后才发布到总线，连接收到的事件一定能在数据库里查到，续传不会丢。
    2. 终态只有一个：任务结束后不再接受任何事件，终态事件和状态更新在同一个事务里。

    这里的方法都是普通函数，没有 await：写库、提交、发布一气呵成，中间不会切到别的任务，
    也不会在提交之后、发布之前被取消（取消只会发生在 await 处）。
    """

    def __init__(self, db: Database, bus: EventBus) -> None:
        self._db = db
        self._bus = bus

    def _ensure_own_transaction(self) -> None:
        """这里的方法自己开事务、提交后发布事件。在别人的事务里调用时，transaction() 会并入外层，
        事件就会在外层提交之前发布出去，破坏「先落库再推送」，所以直接报错。"""
        if self._db.in_transaction:
            raise RuntimeError("RunEvents 的方法不能在外层事务里调用")

    # region 追加事件
    def append(
        self,
        run_id: str,
        type: EventType,
        data: dict[str, object],
        also_write: Callable[[], None] | None = None,
    ) -> RunEvent | None:
        """追加一个非终态事件。任务已经结束（比如刚被取消）时什么都不写，返回 None。

        also_write 在同一个事务里执行，用于让状态变化和对应的事件一起提交。
        """
        self._ensure_own_transaction()
        with transaction(self._db):
            if is_terminal(get_run(self._db, run_id).status):
                return None
            if also_write is not None:
                also_write()
            event = insert_event(self._db, run_id, type, data, now())
        self._bus.publish(event)
        return event

    # endregion 追加事件

    def mark_started(self, run_id: str) -> bool:
        """queued → running 并写入 run.started；任务已被取消时返回 False，执行器不再继续。"""
        self._ensure_own_transaction()
        with transaction(self._db):
            at = now()
            if not change_status(self._db, run_id, "queued", "running", at):
                return False
            event = insert_event(self._db, run_id, "run.started", {}, at)
        self._bus.publish(event)
        return True

    # region 写终态
    def finish(
        self, run_id: str, outcome: RunOutcome, also_write: Callable[[], None] | None = None
    ) -> bool:
        """写入终态和终态事件；任务已经结束时返回 False，不写任何东西。

        also_write 只在终态写成功时、在同一个事务里执行，用于一并收尾相关数据。
        """
        self._ensure_own_transaction()
        with transaction(self._db):
            at = now()
            if not finish_run(self._db, run_id, outcome, at):
                return False
            if also_write is not None:
                also_write()
            event = insert_event(self._db, run_id, *terminal_event(outcome), at)
        self._bus.publish(event)
        return True

    # endregion 写终态


def terminal_event(outcome: RunOutcome) -> tuple[EventType, dict[str, object]]:
    match outcome:
        case Completed(output=output, truncated=truncated):
            return "run.completed", {"output": output} | ({"truncated": True} if truncated else {})
        case Failed(error=error):
            return "run.failed", {"error": run_error_json(error)}
        case Cancelled():
            return "run.cancelled", {}

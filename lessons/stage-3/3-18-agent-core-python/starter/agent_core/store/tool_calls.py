import sqlite3
from dataclasses import dataclass
from typing import Literal

from agent_core.db.transaction import Database
from agent_core.todo import unfinished

type ToolCallStatus = Literal[
    "requested", "waiting_approval", "approved", "rejected", "completed", "failed"
]
type Decision = Literal["approve", "reject"]

DECISIONS: dict[str, Decision] = {"approve": "approve", "reject": "reject"}


@dataclass(frozen=True, slots=True)
class ToolCall:
    id: str
    run_id: str
    name: str
    arguments: str
    """模型给出的参数原文；用户 approve 时带了新参数则是新参数的 JSON。"""
    status: str
    decision: Decision | None


# region 工具调用
def insert_tool_call(
    db: Database, *, call_id: str, run_id: str, name: str, arguments: str, created_at: str
) -> None:
    raise unfinished(1, "store/tool_calls.py 的 insert_tool_call")


def find_tool_call(db: Database, run_id: str, call_id: str) -> ToolCall | None:
    raise unfinished(1, "store/tool_calls.py 的 find_tool_call")


def set_tool_call_status(
    db: Database, call_id: str, status: ToolCallStatus, updated_at: str
) -> None:
    raise unfinished(1, "store/tool_calls.py 的 set_tool_call_status")


def record_decision(
    db: Database, call_id: str, decision: Decision, final_arguments: str, updated_at: str
) -> None:
    raise unfinished(1, "store/tool_calls.py 的 record_decision")


def record_tool_result(
    db: Database,
    call_id: str,
    *,
    result: str | None = None,
    error_code: str | None = None,
    updated_at: str,
) -> None:
    """result 和 error_code 二选一：有 error_code 记为失败，否则记为完成。"""
    raise unfinished(1, "store/tool_calls.py 的 record_tool_result")


def close_unfinished_tool_calls(
    db: Database, run_id: str, error_code: str, updated_at: str
) -> None:
    """任务结束时还没有结果的调用（已登记、等待确认、已同意但没执行完）一并收尾为 failed，
    不留下「任务已结束、调用还在等待确认」的数据。"""
    raise unfinished(1, "store/tool_calls.py 的 close_unfinished_tool_calls")


# endregion 工具调用


def to_tool_call(row: sqlite3.Row) -> ToolCall:
    raise unfinished(1, "store/tool_calls.py 的 to_tool_call")

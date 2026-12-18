import sqlite3
from dataclasses import dataclass
from typing import Literal

from agent_core.db.rows import nullable_text, text
from agent_core.db.transaction import Database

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
    db.execute(
        """INSERT INTO tool_calls (id, run_id, name, arguments, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'requested', ?, ?)""",
        (call_id, run_id, name, arguments, created_at, created_at),
    )


def find_tool_call(db: Database, run_id: str, call_id: str) -> ToolCall | None:
    row = db.execute(
        "SELECT * FROM tool_calls WHERE run_id = ? AND id = ?", (run_id, call_id)
    ).fetchone()
    return None if row is None else to_tool_call(row)


def set_tool_call_status(
    db: Database, call_id: str, status: ToolCallStatus, updated_at: str
) -> None:
    db.execute(
        "UPDATE tool_calls SET status = ?, updated_at = ? WHERE id = ?",
        (status, updated_at, call_id),
    )


def record_decision(
    db: Database, call_id: str, decision: Decision, final_arguments: str, updated_at: str
) -> None:
    status = "approved" if decision == "approve" else "rejected"
    db.execute(
        """UPDATE tool_calls SET decision = ?, status = ?, arguments = ?, updated_at = ?
           WHERE id = ?""",
        (decision, status, final_arguments, updated_at, call_id),
    )


def record_tool_result(
    db: Database,
    call_id: str,
    *,
    result: str | None = None,
    error_code: str | None = None,
    updated_at: str,
) -> None:
    """result 和 error_code 二选一：有 error_code 记为失败，否则记为完成。"""
    db.execute(
        "UPDATE tool_calls SET status = ?, result = ?, error_code = ?, updated_at = ? WHERE id = ?",
        ("failed" if error_code else "completed", result, error_code, updated_at, call_id),
    )


def close_unfinished_tool_calls(
    db: Database, run_id: str, error_code: str, updated_at: str
) -> None:
    """任务结束时还没有结果的调用（已登记、等待确认、已同意但没执行完）一并收尾为 failed，
    不留下「任务已结束、调用还在等待确认」的数据。"""
    db.execute(
        """UPDATE tool_calls SET status = 'failed', error_code = ?, updated_at = ?
           WHERE run_id = ? AND status IN ('requested', 'waiting_approval', 'approved')""",
        (error_code, updated_at, run_id),
    )


# endregion 工具调用


def to_tool_call(row: sqlite3.Row) -> ToolCall:
    decision = nullable_text(row, "decision")
    return ToolCall(
        id=text(row, "id"),
        run_id=text(row, "run_id"),
        name=text(row, "name"),
        arguments=text(row, "arguments"),
        status=text(row, "status"),
        decision=None if decision is None else DECISIONS[decision],
    )

import sqlite3
from dataclasses import dataclass
from typing import Literal, get_args

from agent_core.db.transaction import Database
from agent_core.store.outcomes import RunError, RunOutcome
from agent_core.todo import unfinished

type RunStatus = Literal[
    "queued", "running", "waiting_approval", "completed", "failed", "cancelled"
]

STATUSES: dict[str, RunStatus] = {status: status for status in get_args(RunStatus.__value__)}
"""库里读出的字符串查这张表得到 RunStatus：不在取值范围内时立即报错。"""
TERMINAL_STATUSES = frozenset({"completed", "failed", "cancelled"})
# 写进 SQL 的终态列表，与 TERMINAL_STATUSES 保持一致
TERMINAL_SQL = "('completed','failed','cancelled')"


@dataclass(frozen=True, slots=True)
class Run:
    id: str
    owner: str
    session_id: str
    status: RunStatus
    input: str
    output: str | None
    error: RunError | None
    last_seq: int
    steps: int
    idempotency_key: str | None
    request_hash: str | None
    created_at: str
    updated_at: str
    ended_at: str | None


def is_terminal(status: RunStatus) -> bool:
    """终态的任务不再变化，状态和事件都一样。"""
    return status in TERMINAL_STATUSES


# region 任务的读写
def insert_run(
    db: Database,
    *,
    run_id: str,
    owner: str,
    session_id: str,
    input: str,
    idempotency_key: str | None,
    request_hash: str,
    created_at: str,
) -> None:
    raise unfinished(1, "store/runs.py 的 insert_run")


def find_run(db: Database, run_id: str, owner: str) -> Run | None:
    """按 id 和归属一起查：别人的任务和不存在的任务对调用方来说没有区别。"""
    raise unfinished(1, "store/runs.py 的 find_run")


def get_run(db: Database, run_id: str) -> Run:
    """执行器内部使用：执行器只处理已经通过归属检查创建的任务。"""
    raise unfinished(1, "store/runs.py 的 get_run")


def find_run_by_idempotency_key(db: Database, owner: str, key: str) -> Run | None:
    raise unfinished(1, "store/runs.py 的 find_run_by_idempotency_key")


def has_unfinished_run(db: Database, session_id: str) -> bool:
    raise unfinished(1, "store/runs.py 的 has_unfinished_run")


def list_unfinished_run_ids(db: Database) -> list[str]:
    raise unfinished(1, "store/runs.py 的 list_unfinished_run_ids")


def change_status(
    db: Database, run_id: str, from_: RunStatus, to: RunStatus, updated_at: str
) -> bool:
    """只在任务当前处于 from_ 状态时改成 to，返回是否真的改了。

    带条件更新是为了处理并发：比如取消先发生，执行器再想把它改成 running 就不会成功。
    """
    raise unfinished(1, "store/runs.py 的 change_status")


def increment_steps(db: Database, run_id: str, updated_at: str) -> None:
    raise unfinished(1, "store/runs.py 的 increment_steps")


# endregion 任务的读写


# region 写终态
def finish_run(db: Database, run_id: str, outcome: RunOutcome, ended_at: str) -> bool:
    """只在任务还没结束时写入终态，返回是否写成功。

    取消和完成可能同时发生，两边都调用这里，只有先执行的一方会成功，
    成功的一方才写终态事件，保证每个任务恰好有一个终态事件。
    """
    raise unfinished(1, "store/runs.py 的 finish_run")


# endregion 写终态


def to_run(row: sqlite3.Row) -> Run:
    raise unfinished(1, "store/runs.py 的 to_run")

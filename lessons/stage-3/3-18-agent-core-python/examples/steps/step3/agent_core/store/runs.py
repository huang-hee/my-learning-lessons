import json
import sqlite3
from dataclasses import dataclass
from typing import Literal, get_args

from agent_core.db.rows import integer, nullable_text, text
from agent_core.db.transaction import Database
from agent_core.store.outcomes import Cancelled, Completed, Failed, RunError, RunOutcome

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
    db.execute(
        """INSERT INTO runs (id, owner, session_id, status, input, idempotency_key, request_hash,
                             created_at, updated_at)
           VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?)""",
        (run_id, owner, session_id, input, idempotency_key, request_hash, created_at, created_at),
    )


def find_run(db: Database, run_id: str, owner: str) -> Run | None:
    """按 id 和归属一起查：别人的任务和不存在的任务对调用方来说没有区别。"""
    row = db.execute("SELECT * FROM runs WHERE id = ? AND owner = ?", (run_id, owner)).fetchone()
    return None if row is None else to_run(row)


def get_run(db: Database, run_id: str) -> Run:
    """执行器内部使用：执行器只处理已经通过归属检查创建的任务。"""
    row = db.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
    if row is None:
        raise LookupError(f"任务不存在：{run_id}")
    return to_run(row)


def find_run_by_idempotency_key(db: Database, owner: str, key: str) -> Run | None:
    row = db.execute(
        "SELECT * FROM runs WHERE owner = ? AND idempotency_key = ?", (owner, key)
    ).fetchone()
    return None if row is None else to_run(row)


def has_unfinished_run(db: Database, session_id: str) -> bool:
    row = db.execute(
        f"SELECT 1 FROM runs WHERE session_id = ? AND status NOT IN {TERMINAL_SQL} LIMIT 1",
        (session_id,),
    ).fetchone()
    return row is not None


def list_unfinished_run_ids(db: Database) -> list[str]:
    rows = db.execute(f"SELECT id FROM runs WHERE status NOT IN {TERMINAL_SQL} ORDER BY created_at")
    return [text(row, "id") for row in rows]


def change_status(
    db: Database, run_id: str, from_: RunStatus, to: RunStatus, updated_at: str
) -> bool:
    """只在任务当前处于 from_ 状态时改成 to，返回是否真的改了。

    带条件更新是为了处理并发：比如取消先发生，执行器再想把它改成 running 就不会成功。
    """
    cursor = db.execute(
        "UPDATE runs SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
        (to, updated_at, run_id, from_),
    )
    return cursor.rowcount == 1


def increment_steps(db: Database, run_id: str, updated_at: str) -> None:
    db.execute(
        "UPDATE runs SET steps = steps + 1, updated_at = ? WHERE id = ?", (updated_at, run_id)
    )


# endregion 任务的读写


# region 写终态
def finish_run(db: Database, run_id: str, outcome: RunOutcome, ended_at: str) -> bool:
    """只在任务还没结束时写入终态，返回是否写成功。

    取消和完成可能同时发生，两边都调用这里，只有先执行的一方会成功，
    成功的一方才写终态事件，保证每个任务恰好有一个终态事件。
    """
    output: str | None = None
    error: RunError | None = None
    match outcome:
        case Completed():
            status, output = "completed", outcome.output
        case Failed():
            status, error = "failed", outcome.error
        case Cancelled():
            status = "cancelled"
    cursor = db.execute(
        f"""UPDATE runs
            SET status = ?, output = ?, error_code = ?, error_message = ?, error_details = ?,
                updated_at = ?, ended_at = ?
            WHERE id = ? AND status NOT IN {TERMINAL_SQL}""",
        (
            status,
            output,
            None if error is None else error.code,
            None if error is None else error.message,
            None if error is None or error.details is None else json.dumps(error.details),
            ended_at,
            ended_at,
            run_id,
        ),
    )
    return cursor.rowcount == 1


# endregion 写终态


def to_run(row: sqlite3.Row) -> Run:
    error_code = nullable_text(row, "error_code")
    details = nullable_text(row, "error_details")
    return Run(
        id=text(row, "id"),
        owner=text(row, "owner"),
        session_id=text(row, "session_id"),
        status=STATUSES[text(row, "status")],
        input=text(row, "input"),
        output=nullable_text(row, "output"),
        error=None
        if error_code is None
        else RunError(
            code=error_code,
            message=nullable_text(row, "error_message") or "",
            details=None if details is None else json.loads(details),
        ),
        last_seq=integer(row, "last_seq"),
        steps=integer(row, "steps"),
        idempotency_key=nullable_text(row, "idempotency_key"),
        request_hash=nullable_text(row, "request_hash"),
        created_at=text(row, "created_at"),
        updated_at=text(row, "updated_at"),
        ended_at=nullable_text(row, "ended_at"),
    )

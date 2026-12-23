"""示例共用：临时数据库、建表、样例数据。示例用的是参考答案的 JobStore 和 Worker。"""

import asyncio
import sys
from collections.abc import Callable, Coroutine, Iterator
from contextlib import contextmanager
from pathlib import Path

import psycopg
from lesson_kit import start_postgres
from psycopg.rows import TupleRow

LESSON = Path(__file__).resolve().parent.parent
SOLUTION = LESSON / "solution"
sys.path.insert(0, str(SOLUTION))
from job_store import Job, JobStore, PermanentFailure, TransientFailure  # noqa: E402
from worker import Worker  # noqa: E402

__all__ = ["Job", "JobStore", "PermanentFailure", "TransientFailure", "Worker"]


@contextmanager
def temporary_url() -> Iterator[str]:
    """启动临时 PostgreSQL，建表并写入一个会话，退出时删掉。"""
    with start_postgres() as postgres, postgres.create_database() as database:
        with psycopg.connect(database.url) as conn:
            conn.execute((SOLUTION / "schema.sql").read_text(encoding="utf-8"))
            conn.execute("insert into sessions values ('ses_notes', 'alice', '资料', now(), now())")
            conn.execute("insert into quotas values ('alice', 10)")
        yield database.url


def fetch(url: str, sql: str, *params: object) -> TupleRow:
    with psycopg.connect(url) as conn:
        row = conn.execute(sql, params).fetchone()
    assert row is not None
    return row


def execute(url: str, sql: str, *params: object) -> None:
    with psycopg.connect(url) as conn:
        conn.execute(sql, params)


def run[T](work: Coroutine[object, object, T]) -> T:
    """psycopg 的异步连接在 Windows 上要用 SelectorEventLoop。"""
    factory: Callable[[], asyncio.AbstractEventLoop] | None = (
        asyncio.SelectorEventLoop if sys.platform == "win32" else None
    )
    with asyncio.Runner(loop_factory=factory) as runner:
        return runner.run(work)

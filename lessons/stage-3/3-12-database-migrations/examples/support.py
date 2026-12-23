"""示例共用：临时数据库、建表、几行样例数据。示例用的是参考答案的模型和 Database。"""

import asyncio
import sys
from collections.abc import AsyncIterator, Callable, Coroutine, Iterator
from contextlib import asynccontextmanager, contextmanager
from datetime import UTC, datetime
from pathlib import Path

from alembic import command
from alembic.config import Config
from lesson_kit import start_postgres

LESSON = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(LESSON / "solution"))
from database import Database, database_url  # noqa: E402
from migration_config import migration_config  # noqa: E402
from models import MessageRow, SessionRow  # noqa: E402

__all__ = ["Database", "MessageRow", "SessionRow", "database_url", "migration_config"]

AT = datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)


@contextmanager
def temporary_url(revision: str = "head") -> Iterator[str]:
    """启动临时 PostgreSQL，升级到指定版本，退出时删掉。"""
    with start_postgres() as postgres, postgres.create_database() as temporary:
        command.upgrade(migration_config(temporary.url), revision)
        yield temporary.url


@asynccontextmanager
async def open_database(url: str) -> AsyncIterator[Database]:
    database = Database(url)
    try:
        yield database
    finally:
        await database.close()


def session_row(session_id: str, title: str = "主题") -> SessionRow:
    return SessionRow(id=session_id, owner_id="owner", title=title, created_at=AT, updated_at=AT)


def run(main: Callable[[str], Coroutine[object, object, None]]) -> None:
    """psycopg 的异步连接在 Windows 上要用 SelectorEventLoop。"""
    factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    with temporary_url() as url:
        asyncio.run(main(url), loop_factory=factory)


def unlocked_config(url: str) -> Config:
    """起始代码的 env.py（不加锁、不限等锁时间）配参考答案的迁移文件。"""
    config = migration_config(url)
    config.set_main_option("script_location", str(LESSON / "starter" / "migrations"))
    config.set_main_option(
        "version_locations", str(LESSON / "solution" / "migrations" / "versions")
    )
    return config


def index_config(url: str) -> Config:
    """参考答案的迁移，加上 examples/index_versions 里建索引的 0003。"""
    config = migration_config(url)
    config.set_main_option("path_separator", "newline")
    config.set_main_option(
        "version_locations",
        f"{LESSON / 'solution/migrations/versions'}\n{LESSON / 'examples/index_versions'}",
    )
    return config

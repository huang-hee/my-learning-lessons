from collections.abc import Callable, Iterator
from pathlib import Path
from sys import platform

import psycopg
import pytest
from lesson_kit import PostgresService, start_postgres, target_dir

if platform == "win32":
    from asyncio import AbstractEventLoop, SelectorEventLoop

    # psycopg 的异步连接不支持 Windows 默认的 Proactor 事件循环
    def pytest_asyncio_loop_factories() -> dict[str, Callable[[], AbstractEventLoop]]:
        return {"selector": SelectorEventLoop}


@pytest.fixture(scope="session")
def postgres() -> Iterator[PostgresService]:
    with start_postgres() as service:
        yield service


@pytest.fixture
def database(postgres: PostgresService) -> Iterator[str]:
    with postgres.create_database() as db:
        with psycopg.connect(db.url) as conn:
            conn.execute((target_dir() / "schema.sql").read_text())
            conn.execute("""
                insert into sessions values ('ses_alpha', 'alice', '资料整理', now(), now());
                insert into quotas values ('alice', 10)
                """)
        yield db.url


@pytest.fixture(scope="session")
def child_script() -> Path:
    return Path(__file__).resolve().parent.parent / "examples" / "consumer.py"

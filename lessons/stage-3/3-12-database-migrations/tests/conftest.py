from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import AbstractAsyncContextManager
from sys import platform
from types import ModuleType
from typing import Protocol, cast

import psycopg
import pytest
import pytest_asyncio
from lesson_kit import PostgresService, import_target, start_postgres
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

if platform == "win32":
    from asyncio import AbstractEventLoop, SelectorEventLoop

    def pytest_asyncio_loop_factories() -> dict[str, Callable[[], AbstractEventLoop]]:
        return {"selector": SelectorEventLoop}


class DatabaseUnderTest(Protocol):
    @property
    def engine(self) -> AsyncEngine: ...

    @property
    def sessions(self) -> async_sessionmaker[AsyncSession]: ...

    def request(self) -> AbstractAsyncContextManager[AsyncSession]: ...

    async def close(self) -> None: ...


@pytest.fixture(scope="session")
def postgres() -> Iterator[PostgresService]:
    with start_postgres() as service:
        yield service


@pytest.fixture
def empty_url(postgres: PostgresService) -> Iterator[str]:
    with postgres.create_database() as database:
        yield database.url


@pytest.fixture
def seeded_url(empty_url: str) -> str:
    # 固定的判题表结构使仓储用例不依赖本课迁移是否已经写完。
    with psycopg.connect(empty_url) as connection:
        connection.execute("""
            CREATE TABLE sessions (
                id text COLLATE "C" PRIMARY KEY,
                owner_id text NOT NULL,
                title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 60),
                created_at timestamptz NOT NULL,
                updated_at timestamptz NOT NULL,
                archived boolean NOT NULL DEFAULT false
            );
            CREATE TABLE messages (
                id text COLLATE "C" PRIMARY KEY,
                session_id text COLLATE "C" NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
                role text NOT NULL CHECK (role IN ('user', 'assistant')),
                content text NOT NULL,
                created_at timestamptz NOT NULL
            )
            """)
    return empty_url


@pytest.fixture(scope="session")
def db_module() -> ModuleType:
    return import_target("database")


@pytest.fixture(scope="session")
def models() -> ModuleType:
    return import_target("models")


@pytest.fixture(scope="session")
def repository() -> ModuleType:
    return import_target("postgres_repository")


@pytest_asyncio.fixture
async def database(db_module: ModuleType, seeded_url: str) -> AsyncIterator[DatabaseUnderTest]:
    db = cast(DatabaseUnderTest, db_module.Database(seeded_url, pool_size=2, max_overflow=0))
    try:
        yield db
    finally:
        await db.close()

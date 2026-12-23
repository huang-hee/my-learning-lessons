# region setup
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


def database_url(raw_url: str) -> URL:
    if raw_url.startswith("postgres://"):
        raw_url = "postgresql://" + raw_url.removeprefix("postgres://")
    url = make_url(raw_url)
    if url.get_backend_name() != "postgresql":
        raise ValueError("需要 PostgreSQL 连接地址")
    return url.set(drivername="postgresql+psycopg")


class Database:
    def __init__(self, raw_url: str, *, pool_size: int = 5, max_overflow: int = 0) -> None:
        self.engine = create_async_engine(
            database_url(raw_url),
            pool_size=pool_size,
            max_overflow=max_overflow,
            pool_pre_ping=True,
        )
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)

    # endregion setup

    # region request
    @asynccontextmanager
    async def request(self) -> AsyncIterator[AsyncSession]:
        async with self.sessions.begin() as session:
            yield session

    async def close(self) -> None:
        await self.engine.dispose()

    # endregion request

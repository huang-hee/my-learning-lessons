from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


def database_url(raw_url: str) -> URL:
    raw_url = raw_url.replace("postgres://", "postgresql://", 1)
    return make_url(raw_url).set(drivername="postgresql+psycopg")


class Database:
    def __init__(self, raw_url: str, *, pool_size: int = 5, max_overflow: int = 0) -> None:
        self.engine = create_async_engine(database_url(raw_url))
        self.sessions = async_sessionmaker(self.engine)

    @asynccontextmanager
    async def request(self) -> AsyncIterator[AsyncSession]:
        async with self.sessions() as session:
            yield session

    async def close(self) -> None:
        await self.engine.dispose()

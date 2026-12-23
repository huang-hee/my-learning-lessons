"""另一种写法：手写提交和回滚，借出连接时自己检查。"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

logger = logging.getLogger(__name__)


def database_url(raw_url: str) -> URL:
    return make_url(raw_url.replace("postgres://", "postgresql://", 1)).set(
        drivername="postgresql+psycopg"
    )


class Database:
    def __init__(self, raw_url: str, *, pool_size: int = 5, max_overflow: int = 0) -> None:
        self.engine = create_async_engine(
            database_url(raw_url),
            pool_size=pool_size,
            max_overflow=max_overflow,
            pool_pre_ping=True,
            pool_recycle=1800,
        )
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False, autoflush=False)

    @asynccontextmanager
    async def request(self) -> AsyncIterator[AsyncSession]:
        session = self.sessions()
        try:
            yield session
            await session.commit()
            logger.info("提交")
        except BaseException:
            await session.rollback()
            raise
        finally:
            await session.close()

    async def close(self) -> None:
        await self.engine.dispose()

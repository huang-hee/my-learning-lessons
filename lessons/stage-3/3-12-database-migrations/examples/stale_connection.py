"""数据库重启后，池里留着的连接已经断了：不检查会怎样，pool_pre_ping 做了什么。"""

import psycopg
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from examples.support import database_url, run


# region cut
def cut_connections(url: str) -> None:
    """从服务端断开其他所有连接，效果和数据库重启一样：池不会收到通知。"""
    with psycopg.connect(url, autocommit=True) as admin:
        admin.execute(
            "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity "
            "WHERE datname = current_database() AND pid <> pg_backend_pid()"
        )


# endregion cut


# region attempt
async def query(engine: AsyncEngine, name: str) -> None:
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
        print(f"  {name}：成功")
    except OperationalError as error:
        reason = str(error.orig).splitlines()[0]
        print(f"  {name}：{type(error).__name__}，{reason}")


async def show(url: str, *, pre_ping: bool) -> None:
    print(f"pool_pre_ping={pre_ping}")
    engine = create_async_engine(database_url(url), pool_pre_ping=pre_ping)
    try:
        await query(engine, "第一次请求")
        cut_connections(url)
        await query(engine, "数据库重启后的请求")
        await query(engine, "再下一次请求")
    finally:
        await engine.dispose()


# endregion attempt


async def main(url: str) -> None:
    await show(url, pre_ping=False)
    await show(url, pre_ping=True)


if __name__ == "__main__":
    run(main)

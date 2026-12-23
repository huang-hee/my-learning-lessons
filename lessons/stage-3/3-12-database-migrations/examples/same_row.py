"""两个请求同时给同一个会话的标题追加标签：丢失更新、行锁、可重复读加整笔重试。"""

import asyncio
import random
import warnings
from collections.abc import Awaitable, Callable

from sqlalchemy import select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from examples.support import Database, SessionRow, open_database, run, session_row

TARGET = select(SessionRow).where(SessionRow.id == "ses_plan")


async def reset(database: Database) -> None:
    async with database.request() as db:
        await db.merge(session_row("ses_plan", "计划"))


async def title(database: Database) -> str:
    async with database.request() as db:
        return (await db.scalars(TARGET)).one().title


# region lost
async def add_tag(database: Database, tag: str, both_read: asyncio.Barrier) -> None:
    async with database.request() as db:
        row = (await db.scalars(TARGET)).one()
        await both_read.wait()
        row.title += tag


async def lost_update(database: Database) -> None:
    both_read = asyncio.Barrier(2)
    async with asyncio.TaskGroup() as group:
        group.create_task(add_tag(database, "#周一", both_read))
        group.create_task(add_tag(database, "#周二", both_read))


# endregion lost


# region atomic
async def add_tag_atomic(database: Database, tag: str) -> None:
    statement = update(SessionRow).where(SessionRow.id == "ses_plan")
    async with database.request() as db:
        await db.execute(statement.values(title=SessionRow.title + tag))


# endregion atomic


# region for-update
async def add_tag_locked(database: Database, tag: str) -> None:
    async with database.request() as db:
        row = (await db.scalars(TARGET.with_for_update())).one()
        row.title += tag


# endregion for-update


# region stale
async def lock_after_reading(database: Database) -> None:
    async with database.request() as db:
        row = (await db.scalars(TARGET)).one()
        await add_tag_locked(database, "#别人改的")
        locked = (await db.scalars(TARGET.with_for_update())).one()
        print(f"  加锁重读，还是同一个对象：{locked is row}，标题：{locked.title}")
        fresh = TARGET.with_for_update().execution_options(populate_existing=True)
        print(f"  加上 populate_existing：{(await db.scalars(fresh)).one().title}")


# endregion stale


# region retry
RETRYABLE = {"40001", "40P01"}


async def run_transaction(
    database: Database, work: Callable[[AsyncSession], Awaitable[None]], *, attempts: int = 5
) -> int:
    for attempt in range(1, attempts + 1):
        try:
            async with database.request() as db:
                await db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
                await work(db)
            return attempt
        except DBAPIError as error:
            if getattr(error.orig, "sqlstate", None) not in RETRYABLE or attempt == attempts:
                raise
            await asyncio.sleep(random.uniform(0, 0.02 * 2**attempt))
    raise AssertionError("attempts 至少为 1")


# endregion retry


# region repeatable
async def repeatable_read(database: Database) -> None:
    both_read = asyncio.Barrier(2)

    def tagger(tag: str) -> Callable[[AsyncSession], Awaitable[None]]:
        first = True

        async def work(db: AsyncSession) -> None:
            nonlocal first
            row = (await db.scalars(TARGET)).one()
            if first:
                first = False
                await both_read.wait()
            row.title += tag

        return work

    used = await asyncio.gather(
        run_transaction(database, tagger("#周一")), run_transaction(database, tagger("#周二"))
    )
    print(f"  两笔事务各执行了几次：{sorted(used)}")


# endregion repeatable


# region scope
async def isolation_scope(database: Database) -> None:
    level = text("SHOW transaction_isolation")
    async with database.request() as db:
        await db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        print(f"  这一笔：{await db.scalar(level)}")
    async with database.request() as db:
        print(f"  连接归还后，下一笔：{await db.scalar(level)}")
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            await db.connection(execution_options={"isolation_level": "REPEATABLE READ"})
        print(f"  执行过 SQL 再设：{await db.scalar(level)}，警告：{caught[0].message}")


# endregion scope


async def main(url: str) -> None:
    async with open_database(url) as database:
        print("① 读已提交，读出来改完再写回")
        await reset(database)
        await lost_update(database)
        print(f"  最后的标题：{await title(database)}")

        print("② 写成一条 UPDATE，在数据库里拼接")
        await reset(database)
        await asyncio.gather(add_tag_atomic(database, "#周一"), add_tag_atomic(database, "#周二"))
        print(f"  最后的标题：{await title(database)}")

        print("③ 读的时候用 with_for_update() 锁住这一行")
        await reset(database)
        await asyncio.gather(add_tag_locked(database, "#周一"), add_tag_locked(database, "#周二"))
        print(f"  最后的标题：{await title(database)}")

        print("④ 同一个会话里先读过，再加锁读一次")
        await reset(database)
        await lock_after_reading(database)

        print("⑤ 可重复读，遇到 40001 整笔重来")
        await reset(database)
        await repeatable_read(database)
        print(f"  最后的标题：{await title(database)}")

        print("⑥ 隔离级别设在哪一层")
        await isolation_scope(database)


if __name__ == "__main__":
    run(main)

"""一页 20 个会话、每个 50 条消息，三种写法各查几次、取回几行。"""

from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import Engine, event, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from examples.support import AT, MessageRow, SessionRow, open_database, run, session_row


# region counter
@dataclass
class Counter:
    queries: int = 0
    rows: int = 0


@contextmanager
def count_queries(engine: Engine) -> Iterator[Counter]:
    counter = Counter()

    def after(_conn, cursor, _statement, _parameters, _context, _many):  # type: ignore[no-untyped-def]
        counter.queries += 1
        counter.rows += max(cursor.rowcount, 0)

    event.listen(engine, "after_cursor_execute", after)
    try:
        yield counter
    finally:
        event.remove(engine, "after_cursor_execute", after)


# endregion counter

PAGE = select(SessionRow).order_by(SessionRow.id).limit(20)
NEWEST = (MessageRow.created_at.desc(), MessageRow.id.desc())
type Titles = list[tuple[str, str]]


# region loop
async def one_by_one(db: AsyncSession) -> Titles:
    result = []
    for session in (await db.scalars(PAGE)).all():
        newest = (
            select(MessageRow).where(MessageRow.session_id == session.id).order_by(*NEWEST).limit(1)
        )
        message = (await db.scalars(newest)).one()
        result.append((session.id, message.content))
    return result


# endregion loop


# region whole-history
async def whole_history(db: AsyncSession) -> Titles:
    page = PAGE.options(selectinload(SessionRow.messages))
    result = []
    for session in (await db.scalars(page)).all():
        message = max(session.messages, key=lambda item: (item.created_at, item.id))
        result.append((session.id, message.content))
    return result


# endregion whole-history


# region window
async def window(db: AsyncSession) -> Titles:
    page = PAGE.subquery()
    position = func.row_number().over(partition_by=MessageRow.session_id, order_by=NEWEST)
    ranked = select(MessageRow, position.label("position")).subquery()
    session, message = aliased(SessionRow, page), aliased(MessageRow, ranked)
    statement = (
        select(session, message)
        .join(message, (message.session_id == session.id) & (ranked.c.position == 1))
        .order_by(session.id)
    )
    return [(row.id, last.content) for row, last in await db.execute(statement)]


# endregion window


# region main
async def main(url: str) -> None:
    async with open_database(url) as database:
        async with database.request() as db:
            for n in range(20):
                db.add(session_row(f"ses_{n:02}"))
                db.add_all(
                    MessageRow(
                        id=f"msg_{n:02}_{k:02}",
                        session_id=f"ses_{n:02}",
                        role="user",
                        content=f"第 {k + 1} 条",
                        created_at=AT + timedelta(seconds=k),
                    )
                    for k in range(50)
                )

        ways: dict[str, Callable[[AsyncSession], Awaitable[Titles]]] = {
            "循环里逐个查": one_by_one,
            "selectinload 取整个集合": whole_history,
            "窗口函数在库里挑": window,
        }
        answers = []
        for name, work in ways.items():
            async with database.request() as db:
                with count_queries(database.engine.sync_engine) as counter:
                    answers.append(await work(db))
            print(f"{name}：查询 {counter.queries} 次，取回 {counter.rows} 行")
        print(f"三种写法结果相同：{answers[0] == answers[1] == answers[2]}")


if __name__ == "__main__":
    run(main)
# endregion main

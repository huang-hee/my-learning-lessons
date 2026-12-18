import asyncio
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import psycopg
from alembic import command
from lesson_kit import start_postgres
from sqlalchemy import select, text
from sqlalchemy.exc import MissingGreenlet, StatementError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, lazyload, selectinload
from sqlalchemy.orm.exc import DetachedInstanceError

sys.path.insert(0, str(Path.cwd()))
import models  # noqa: E402
from database import Database  # noqa: E402
from domain import ChatMessage, ChatSession  # noqa: E402
from migration_config import migration_config  # noqa: E402
from postgres_repository import PostgresSessionRepository  # noqa: E402

AT = datetime(2026, 1, 2, 3, 4, 5, 678000, tzinfo=UTC)


# region load
async def inspect_loading(db: AsyncSession) -> None:
    session_row = models.SessionRow
    statement = select(session_row).where(session_row.id == "ses_identity")
    first = (await db.scalars(statement.options(lazyload(session_row.messages)))).one()
    again = await db.get(session_row, "ses_identity")
    print(f"同一会话的主键命中同一个对象：{first is again}")
    try:
        print(first.messages)
    except (MissingGreenlet, StatementError) as error:
        original = error.orig if isinstance(error, StatementError) else error
        if not isinstance(original, MissingGreenlet):
            raise
        print(f"直接读取未加载的关系：{type(original).__name__}")

    separate = (await db.scalars(statement.options(selectinload(session_row.messages)))).one()
    db.expunge_all()
    joined = (await db.scalars(statement.options(joinedload(session_row.messages)))).unique().one()
    print(
        f"selectinload 和 joinedload 读到的消息数：{len(separate.messages)}、{len(joined.messages)}"
    )


# endregion load


async def show_queries(database: Database) -> None:
    print("① 会话与消息")
    async with database.request() as db:
        repo = PostgresSessionRepository(db)
        await repo.create(
            ChatSession("ses_newer", "owner", "刚改名", AT, AT + timedelta(seconds=5))
        )
        await repo.create(ChatSession("ses_replied", "owner", "收到新消息", AT, AT))
        if await repo.get("ses_replied") is not None:
            await repo.add_message(
                ChatMessage(
                    "msg_reply", "ses_replied", "assistant", "你好", AT + timedelta(seconds=8)
                )
            )
        summaries = await repo.list_with_last_message("owner", limit=10)
    if not summaries:
        print("还没有查到会话摘要")
    for session, message in summaries:
        reply = "无消息" if message is None else message.content
        print(f"{session.id}：{reply}")


# region atomic
async def show_transaction(database: Database) -> None:
    print("② 两次写入共用一个事务")
    try:
        async with database.request() as db:
            repo = PostgresSessionRepository(db)
            await repo.create(ChatSession("ses_lost", "owner", "等两步都完成", AT, AT))
            raise ValueError("模拟第二步失败")
    except ValueError as error:
        print(error)
    async with database.request() as db:
        repo = PostgresSessionRepository(db)
        await repo.create(ChatSession("ses_saved", "owner", "正常完成", AT, AT))
    async with database.request() as db:
        saved = await db.scalar(text("SELECT id FROM sessions WHERE id = 'ses_saved'"))
        remaining = await db.scalar(text("SELECT id FROM sessions WHERE id = 'ses_lost'"))
    print(f"成功请求的写入是否还在：{saved is not None}")
    print(f"失败请求的第一步写入是否还在：{remaining is not None}")


# endregion atomic


async def show_orm(database: Database) -> None:
    print("③ ORM 对象怎样读")
    if not hasattr(models, "SessionRow"):
        print("还没有定义会话表模型")
        return
    async with database.sessions.begin() as db:
        db.add(
            models.SessionRow(
                id="ses_identity", owner_id="owner", title="对象身份", created_at=AT, updated_at=AT
            )
        )
        await db.flush()
        db.add(
            models.MessageRow(
                id="msg_identity",
                session_id="ses_identity",
                role="user",
                content="你好",
                created_at=AT,
            )
        )
    async with database.sessions() as db:
        await inspect_loading(db)
    async with database.sessions.begin() as db:
        row = await db.get(models.SessionRow, "ses_identity")
    if row is not None:
        try:
            print(f"提交并关闭会话之后：{row.title}")
        except DetachedInstanceError as error:
            print(f"提交并关闭会话之后：{type(error).__name__}")


# region old_writer
def legacy_write(raw_url: str, session_id: str) -> None:
    with psycopg.connect(raw_url) as writer:
        writer.execute(
            "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
            "VALUES (%s, 'legacy', '旧版继续写入', %s, %s)",
            (session_id, AT, AT),
        )


# endregion old_writer


async def main() -> None:
    with start_postgres() as postgres, postgres.create_database() as temporary:
        configuration = migration_config(temporary.url)
        command.upgrade(configuration, "0001")
        legacy_write(temporary.url, "ses_legacy_before")
        command.upgrade(configuration, "head")
        legacy_write(temporary.url, "ses_legacy_after")
        database = Database(temporary.url)
        try:
            await show_queries(database)
            await show_transaction(database)
            await show_orm(database)
        finally:
            await database.close()
        print("④ 旧版写法不传 archived")
        with psycopg.connect(temporary.url) as checker:
            has_column = checker.execute(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = 'sessions' "
                "AND column_name = 'archived'"
            ).fetchone()
            if has_column is None:
                print("已写入两条旧版数据，归档字段还未迁移")
            else:
                for session_id, archived in checker.execute(
                    "SELECT id, archived FROM sessions WHERE owner_id = 'legacy' ORDER BY id DESC"
                ):
                    print(f"{session_id}：archived={archived}")


if __name__ == "__main__":
    factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    asyncio.run(main(), loop_factory=factory)

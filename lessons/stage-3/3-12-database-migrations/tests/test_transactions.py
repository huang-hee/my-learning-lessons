import asyncio
from types import ModuleType
from typing import cast

import psycopg
from conftest import DatabaseUnderTest
from lesson_kit import assert_equal, assert_no_raise, assert_raises_async, await_within, explain
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import AsyncAdaptedQueuePool
from test_repository import TIME_LIMIT, make_repo, make_session

INSERT = text(
    "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
    "VALUES (:id, 'owner', '主题', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
)


async def test_rollback(
    database: DatabaseUnderTest, seeded_url: str, repository: ModuleType, models: ModuleType
) -> None:
    """请求成功才提交，出错回滚整次请求并归还连接；提交后仍能读取已加载的字段"""
    pool = cast(AsyncAdaptedQueuePool, database.engine.pool)

    async def write_then_fail() -> None:
        async with database.request() as db:
            repo = make_repo(repository, db)
            row = make_session("ses_rolled")
            await repo.create(row)
            await repo.create(row)

    await assert_raises_async(
        (IntegrityError, psycopg.errors.UniqueViolation),
        write_then_fail(),
        note="第二次插入应触发主键冲突，检查仓储方法是否提前提交并关闭了请求的事务",
        seconds=TIME_LIMIT,
    )
    assert_equal("失败退出请求后连接归还池", expected=0, actual=pool.checkedout())
    async with database.request() as db:
        await await_within(
            make_repo(repository, db).create(make_session("ses_saved")), seconds=TIME_LIMIT
        )
    assert_equal("成功退出请求后连接归还池", expected=0, actual=pool.checkedout())
    with psycopg.connect(seeded_url) as checker:
        rows = checker.execute("SELECT id FROM sessions ORDER BY id").fetchall()
    assert_equal(
        "失败请求的第一笔写入应撤销，检查仓储方法是否提前提交",
        expected=False,
        actual=("ses_rolled",) in rows,
    )
    assert_equal(
        "正常退出的请求应留下记录，检查 request() 是否在正常退出时提交",
        expected=[("ses_saved",)],
        actual=rows,
    )
    await check_commit_fields(database, models)


async def test_concurrency(database: DatabaseUnderTest, seeded_url: str) -> None:
    """两个并发请求各自持有会话，失败互不影响"""
    reached = asyncio.Barrier(2)
    failure = ValueError("取消本次业务操作")
    session_hint = "检查 request() 是否为每次调用创建独立会话，并分别提交或回滚"

    async def work(session_id: str, *, fail: bool) -> None:
        passed_barrier = False
        try:
            async with database.request() as db:
                await db.execute(INSERT, {"id": session_id})
                await reached.wait()
                passed_barrier = True
                if fail:
                    raise failure
        except Exception:
            if not passed_barrier:
                await reached.abort()
            raise

    results = await await_within(
        asyncio.gather(
            work("ses_rolled", fail=True), work("ses_saved", fail=False), return_exceptions=True
        ),
        seconds=TIME_LIMIT,
        note=session_hint,
    )
    assert_equal(session_hint, expected=[failure, None], actual=results)
    with psycopg.connect(seeded_url) as checker:
        rows = checker.execute("SELECT id FROM sessions ORDER BY id").fetchall()
    assert_equal(
        "只有成功请求写入保留，检查两个 request() 是否分别提交和回滚",
        expected=[("ses_saved",)],
        actual=rows,
    )


async def check_commit_fields(database: DatabaseUnderTest, models: ModuleType) -> None:
    row_type = models.SessionRow
    async with database.sessions.begin() as db:
        await db.execute(INSERT, {"id": "ses_fields"})
        row = await db.get(row_type, "ses_fields")
        if row is None:
            raise AssertionError(explain("数据库读回刚写入的会话", expected="会话", actual=None))
        assert_equal("提交前读取已加载标题", expected="主题", actual=row.title)
    title = assert_no_raise(
        lambda: row.title, note="关闭会话后无法补读字段，检查提交时是否让字段过期"
    )
    assert_equal("关闭会话后读取已加载标题", expected="主题", actual=title)

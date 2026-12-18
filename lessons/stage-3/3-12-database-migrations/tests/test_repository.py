from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from types import ModuleType
from typing import TYPE_CHECKING, Protocol, cast

from conftest import DatabaseUnderTest
from lesson_kit import assert_equal, assert_raises_async, await_within, explain, import_target
from sqlalchemy import Connection, event, text
from sqlalchemy.engine.interfaces import DBAPICursor, ExecutionContext
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.pool import AsyncAdaptedQueuePool

if TYPE_CHECKING:
    from domain import ChatMessage, ChatSession

WHEN = datetime(2026, 1, 2, 3, 4, 5, 678000, tzinfo=UTC)
NEXT = WHEN + timedelta(seconds=1)


class Repository(Protocol):
    async def create(self, session: object) -> None: ...
    async def get(self, session_id: str) -> ChatSession | None: ...
    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool: ...
    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[object]: ...
    async def add_message(self, message: object) -> None: ...
    async def list_messages(self, session_id: str) -> list[ChatMessage]: ...
    async def list_with_last_message(
        self, owner_id: str, *, limit: int
    ) -> list[tuple[object, object | None]]: ...


def make_session(
    session_id: str, *, owner_id: str = "owner", updated: datetime = WHEN, title: str = "主题"
) -> object:
    return import_target("domain").ChatSession(session_id, owner_id, title, WHEN, updated)


def make_message(
    message_id: str, *, session_id: str = "ses_one", created: datetime = WHEN, role: str = "user"
) -> object:
    return import_target("domain").ChatMessage(message_id, session_id, role, "你好", created)


def make_repo(repository: ModuleType, db: AsyncSession) -> Repository:
    return cast(Repository, repository.PostgresSessionRepository(db))


async def test_mappings(db_module: ModuleType, models: ModuleType, seeded_url: str) -> None:
    """用异步引擎连上 PostgreSQL 并映射会话与消息表"""
    from sqlalchemy import select
    from sqlalchemy.engine import make_url

    old_url = seeded_url.replace("postgresql://", "postgres://", 1)
    result = db_module.database_url(old_url)
    parsed = make_url(result)
    assert_equal(
        "旧地址保留用户名、密码、主机和参数",
        expected=make_url(seeded_url).set(drivername="postgresql+psycopg"),
        actual=parsed,
    )
    db = cast(DatabaseUnderTest, db_module.Database(old_url, pool_size=2, max_overflow=1))
    try:
        assert_equal(
            "异步引擎应使用指定的常驻连接数",
            expected=2,
            actual=cast(AsyncAdaptedQueuePool, db.engine.pool).size(),
        )
        async with db.sessions() as session:
            await await_within(session.execute(select(models.SessionRow)), seconds=3)
            await await_within(session.execute(select(models.MessageRow)), seconds=3)
    finally:
        await db.close()


async def test_crud(database: DatabaseUnderTest, repository: ModuleType) -> None:
    """创建、读取和改名符合会话仓储协议"""
    original = make_session("ses_one")
    renamed = make_session("ses_one", updated=NEXT, title="O'Reilly")
    async with database.sessions.begin() as db:
        repo = make_repo(repository, db)
        assert_equal("查找缺失会话", expected=None, actual=await repo.get("ses_absent"))
        assert_equal(
            "更改缺失会话", expected=False, actual=await repo.rename("ses_absent", "空", NEXT)
        )
        await await_within(repo.create(original), seconds=3)
    async with database.sessions.begin() as db:
        await db.execute(text("SET LOCAL TIME ZONE 'Asia/Tokyo'"))
        repo = make_repo(repository, db)
        stored = await repo.get("ses_one")
        assert_equal("重新打开会话后读到完整领域对象", expected=original, actual=stored)
        assert stored is not None
        # 带时区的 datetime 比较的是同一瞬间，单独检查偏移量才能确认返回了 UTC。
        assert_equal(
            "把会话的创建时间和更新时间转换成 UTC",
            expected=[timedelta(0), timedelta(0)],
            actual=[stored.created_at.utcoffset(), stored.updated_at.utcoffset()],
        )
        assert_equal(
            "更改存在的会话应返回 True",
            expected=True,
            actual=await repo.rename("ses_one", "O'Reilly", NEXT),
        )
    async with database.sessions.begin() as db:
        repo = make_repo(repository, db)
        assert_equal("改名只更新标题和更新时间", expected=renamed, actual=await repo.get("ses_one"))
    async with database.sessions() as db:
        repo = make_repo(repository, db)
        await assert_raises_async(
            Exception, repo.create(original), note="重复会话 ID 必须报错", seconds=3
        )


async def test_paging(database: DatabaseUnderTest, repository: ModuleType) -> None:
    """按用户隔离列表并越过游标继续稳定分页"""
    items = [make_session("ses_A"), make_session("ses_z"), make_session("ses_new", updated=NEXT)]
    async with database.sessions.begin() as db:
        for key, owner, updated in [
            ("ses_A", "owner", WHEN),
            ("ses_z", "owner", WHEN),
            ("ses_new", "owner", NEXT),
            ("ses_other", "stranger", NEXT),
        ]:
            await db.execute(
                text(
                    "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
                    "VALUES (:key, :owner, :title, :created, :updated)"
                ),
                {"key": key, "owner": owner, "title": "主题", "created": WHEN, "updated": updated},
            )
    # 3.10 接受有 JSON 空格的合法游标，判题直接送入独立构造好的游标。
    raw = b'{"i": "ses_z", "u": "2026-01-02T03:04:05.678Z"}'
    before = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    async with database.sessions() as db:
        repo = make_repo(repository, db)
        assert_equal(
            "先按更新时间再按 ASCII ID 降序，限定两条",
            expected=[items[2], items[1]],
            actual=await await_within(repo.list_by_owner("owner", limit=2), seconds=3),
        )
        assert_equal(
            "下一页要排除游标本身，保留同一时刻较小的 ID",
            expected=[items[0]],
            actual=await repo.list_by_owner("owner", limit=2, before=before),
        )
        assert_equal(
            "用户参数按值绑定，陌生用户读不到数据",
            expected=[],
            actual=await repo.list_by_owner("owner' OR TRUE", limit=10),
        )


async def test_messages(database: DatabaseUnderTest, repository: ModuleType) -> None:
    """消息按时间和 ID 升序且写消息不改变会话时间"""
    original = make_session("ses_one")
    early_a = make_message("msg_A")
    early_z = make_message("msg_z", role="assistant")
    late = make_message("msg_late", created=NEXT)
    async with database.sessions.begin() as db:
        await db.execute(
            text(
                "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
                "VALUES ('ses_one', 'owner', '主题', :at, :at)"
            ),
            {"at": WHEN},
        )
        repo = make_repo(repository, db)
        for message in [late, early_z, early_a]:
            await await_within(repo.add_message(message), seconds=3)
    async with database.sessions() as db:
        await db.execute(text("SET LOCAL TIME ZONE 'Asia/Tokyo'"))
        repo = make_repo(repository, db)
        messages = await repo.list_messages("ses_one")
        assert_equal(
            "会话有三条消息，较早同时间的消息以 ASCII ID 排序",
            expected=[early_a, early_z, late],
            actual=messages,
        )
        assert_equal(
            "把每条消息的创建时间转换成 UTC",
            expected=[timedelta(0)] * 3,
            actual=[message.created_at.utcoffset() for message in messages],
        )
        assert_equal(
            "不存在的会话没有消息", expected=[], actual=await repo.list_messages("ses_absent")
        )
        stored = (
            await db.execute(
                text("SELECT id, owner_id, title, created_at, updated_at FROM sessions")
            )
        ).one()
        assert_equal(
            "写消息没有改变原会话",
            expected=original,
            actual=import_target("domain").ChatSession(*stored),
        )
    for message in [early_a, make_message("msg_orphan", session_id="ses_absent")]:
        async with database.sessions() as db:
            await assert_raises_async(
                Exception,
                make_repo(repository, db).add_message(message),
                note="重复或找不到会话的消息必须报错",
                seconds=3,
            )


async def test_last_message(database: DatabaseUnderTest, repository: ModuleType) -> None:
    """最近活跃列表带最后一条消息且最多查询两次"""
    empty = make_session("ses_empty", updated=NEXT + timedelta(seconds=1))
    # ses_0 在普通列表前 7 名之外，收到消息后应进入最近活跃榜。
    late = make_message("msg_z", session_id="ses_0", created=NEXT)
    async with database.sessions.begin() as db:
        await db.execute(
            text(
                "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
                "VALUES (:key, :owner, '主题', :at, :updated)"
            ),
            [{"key": f"ses_{n}", "owner": "owner", "at": WHEN, "updated": WHEN} for n in range(7)]
            + [
                {
                    "key": "ses_empty",
                    "owner": "owner",
                    "at": WHEN,
                    "updated": NEXT + timedelta(seconds=1),
                },
                {
                    "key": "ses_other",
                    "owner": "other",
                    "at": WHEN,
                    "updated": WHEN + timedelta(days=1),
                },
            ],
        )
        await db.execute(
            text(
                "INSERT INTO messages (id, session_id, role, content, created_at) "
                "VALUES (:key, 'ses_0', 'user', '你好', :at)"
            ),
            [{"key": key, "at": NEXT} for key in ["msg_B", "msg_z"]],
        )
    queries: list[str] = []

    def record(
        _conn: Connection,
        _cursor: DBAPICursor,
        statement: str,
        _parameters: object,
        _context: ExecutionContext | None,
        _executemany: bool,
    ) -> None:
        queries.append(statement)

    async with database.sessions() as db:
        event.listen(database.engine.sync_engine, "before_cursor_execute", record)
        try:
            rows = await await_within(
                make_repo(repository, db).list_with_last_message("owner", limit=7), seconds=3
            )
        finally:
            event.remove(database.engine.sync_engine, "before_cursor_execute", record)
    expected: list[tuple[object, object | None]] = [(empty, None), (make_session("ses_0"), late)]
    expected += [(make_session(f"ses_{n}"), None) for n in range(6, 1, -1)]
    assert_equal(
        "按最近活跃时间排序后再取前 7 条，保留无消息会话，同一时间的消息选较大 ID",
        expected=expected,
        actual=rows,
    )
    if len(queries) > 2:
        raise AssertionError(
            explain(
                "最后一条消息应成批获取，检查是否在循环里查数据库",
                expected="最多 2 次查询",
                actual=f"{len(queries)} 次查询",
            )
        )

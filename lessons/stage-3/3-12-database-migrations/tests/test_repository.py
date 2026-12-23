from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from types import ModuleType
from typing import TYPE_CHECKING, Protocol, cast

import psycopg
from conftest import DatabaseUnderTest
from lesson_kit import assert_equal, assert_raises_async, await_within, explain, import_target
from sqlalchemy import Connection, event, text
from sqlalchemy.engine.interfaces import DBAPICursor, ExecutionContext
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.pool import AsyncAdaptedQueuePool

if TYPE_CHECKING:
    from domain import ChatMessage, ChatSession

WHEN = datetime(2026, 1, 2, 3, 4, 5, 678000, tzinfo=UTC)
NEXT = WHEN + timedelta(seconds=1)
# 单次数据库操作的上限，按机器很忙时留足余量
TIME_LIMIT = 15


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


HISTORY = text(
    "INSERT INTO messages (id, session_id, role, content, created_at) "
    "SELECT 'msg_old_' || n, 'ses_0', 'user', repeat('旧', 200), "
    "CAST(:at AS timestamptz) - n * interval '1 millisecond' FROM generate_series(1, :count) AS n"
)


def received_size(cursor: DBAPICursor) -> tuple[int, int]:
    """一次查询从数据库取回的行数和字节数。把历史拼成一行 JSON 也会算进字节数。"""
    result = getattr(getattr(cursor, "_cursor", None), "pgresult", None)
    if result is None:
        return max(cursor.rowcount, 0), 0
    cells = range(result.ntuples * result.nfields)
    return result.ntuples, sum(
        len(result.get_value(*divmod(cell, result.nfields)) or b"") for cell in cells
    )


def make_session(
    session_id: str, *, owner_id: str = "owner", updated: datetime = WHEN, title: str = "主题"
) -> object:
    return import_target("domain").ChatSession(session_id, owner_id, title, WHEN, updated)


def make_message(
    message_id: str, *, session_id: str = "ses_one", created: datetime = WHEN, role: str = "user"
) -> object:
    return import_target("domain").ChatMessage(message_id, session_id, role, "你好", created)


def shown_message(message: object | None) -> str:
    return "没有消息" if message is None else str(getattr(message, "id", message))


def make_repo(repository: ModuleType, db: AsyncSession) -> Repository:
    return cast(Repository, repository.PostgresSessionRepository(db))


async def test_mappings(db_module: ModuleType, models: ModuleType, seeded_url: str) -> None:
    """用异步引擎连上 PostgreSQL，映射两张表；池里的连接断掉后，下一次请求仍能执行"""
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
            await await_within(session.execute(select(models.SessionRow)), seconds=TIME_LIMIT)
            await await_within(session.execute(select(models.MessageRow)), seconds=TIME_LIMIT)
        await check_stale_connection(db, seeded_url)
    finally:
        await db.close()


async def check_stale_connection(database: DatabaseUnderTest, seeded_url: str) -> None:
    pid_query = text("SELECT pg_backend_pid()")
    async with database.sessions.begin() as db:
        pid = await await_within(db.scalar(pid_query), seconds=TIME_LIMIT)
    with psycopg.connect(seeded_url, autocommit=True) as admin:
        admin.execute("SELECT pg_terminate_backend(%s, 5000)", (pid,))
    try:
        async with database.sessions.begin() as db:
            await await_within(db.scalar(pid_query), seconds=TIME_LIMIT)
    except DBAPIError as error:
        raise AssertionError(
            explain(
                "第一次请求结束后，服务端断开了池里那条连接（和数据库重启一样），再发一次请求",
                expected="借出连接前发现它已断开，换一条新的，请求照常执行",
                actual=f"请求失败：{type(error.orig).__name__}",
            )
        ) from error


async def test_crud(database: DatabaseUnderTest, repository: ModuleType) -> None:
    """创建、读取和改名会话；消息按时间和 ID 升序，写消息不改变会话时间"""
    original = make_session("ses_one")
    renamed = make_session("ses_one", updated=NEXT, title="O'Reilly")
    async with database.sessions.begin() as db:
        repo = make_repo(repository, db)
        assert_equal("查找缺失会话", expected=None, actual=await repo.get("ses_absent"))
        assert_equal(
            "更改缺失会话", expected=False, actual=await repo.rename("ses_absent", "空", NEXT)
        )
        await await_within(repo.create(original), seconds=TIME_LIMIT)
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
            Exception, repo.create(original), note="重复会话 ID 必须报错", seconds=TIME_LIMIT
        )
    await check_messages(database, repository)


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
            actual=await await_within(repo.list_by_owner("owner", limit=2), seconds=TIME_LIMIT),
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


async def check_messages(database: DatabaseUnderTest, repository: ModuleType) -> None:
    original = make_session("ses_talk")
    early_a = make_message("msg_A", session_id="ses_talk")
    early_z = make_message("msg_z", session_id="ses_talk", role="assistant")
    late = make_message("msg_late", session_id="ses_talk", created=NEXT)
    async with database.sessions.begin() as db:
        await db.execute(
            text(
                "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
                "VALUES ('ses_talk', 'owner', '主题', :at, :at)"
            ),
            {"at": WHEN},
        )
        repo = make_repo(repository, db)
        for message in [late, early_z, early_a]:
            await await_within(repo.add_message(message), seconds=TIME_LIMIT)
    async with database.sessions() as db:
        await db.execute(text("SET LOCAL TIME ZONE 'Asia/Tokyo'"))
        repo = make_repo(repository, db)
        messages = await repo.list_messages("ses_talk")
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
                text(
                    "SELECT id, owner_id, title, created_at, updated_at FROM sessions "
                    "WHERE id = 'ses_talk'"
                )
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
                seconds=TIME_LIMIT,
            )


async def test_last_message(database: DatabaseUnderTest, repository: ModuleType) -> None:
    """最近活跃列表带最后一条消息，最多查询两次，不取回用不到的历史消息"""
    empty = make_session("ses_empty", updated=NEXT + timedelta(seconds=1))
    # ses_0 在普通列表前 7 名之外，收到消息后应进入最近活跃榜。
    late = make_message("msg_z", session_id="ses_0", created=NEXT)
    # ses_5、ses_6 的消息都比 ses_0 的整份历史早。按全局时间取最新几条，只会取到 ses_0 的。
    middle = make_message("msg_b", session_id="ses_5", created=WHEN + timedelta(milliseconds=500))
    early = make_message("msg_c", session_id="ses_6", created=WHEN + timedelta(milliseconds=300))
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
                "VALUES (:key, :session, 'user', '你好', :at)"
            ),
            [
                {"key": "msg_B", "session": "ses_0", "at": NEXT},
                {"key": "msg_z", "session": "ses_0", "at": NEXT},
                {"key": "msg_a", "session": "ses_5", "at": WHEN + timedelta(milliseconds=400)},
                {"key": "msg_b", "session": "ses_5", "at": WHEN + timedelta(milliseconds=500)},
                {"key": "msg_c", "session": "ses_6", "at": WHEN + timedelta(milliseconds=300)},
            ],
        )
        await db.execute(HISTORY, {"count": 300, "at": NEXT})
    received: list[tuple[int, int]] = []

    def record(
        _conn: Connection,
        cursor: DBAPICursor,
        _statement: str,
        _parameters: object,
        _context: ExecutionContext | None,
        _executemany: bool,
    ) -> None:
        received.append(received_size(cursor))

    async with database.sessions() as db:
        event.listen(database.engine.sync_engine, "after_cursor_execute", record)
        try:
            rows = await await_within(
                make_repo(repository, db).list_with_last_message("owner", limit=7),
                seconds=TIME_LIMIT,
            )
        finally:
            event.remove(database.engine.sync_engine, "after_cursor_execute", record)
    for name, message in [("ses_0", late), ("ses_5", middle), ("ses_6", early)]:
        found = [last for session, last in rows if cast("ChatSession", session).id == name]
        if not found:
            raise AssertionError(
                explain(
                    f"会话 {name} 有消息，按最近活跃时间排在前面，应该出现在列表里",
                    expected=f"列表里有 {name}",
                    actual=f"列表里没有它，一共返回 {len(rows)} 个会话",
                )
            )
        if found != [message]:
            raise AssertionError(
                explain(
                    f"三个会话有消息，ses_0 的 302 条都比另外两个的新，看 {name} 那一项。"
                    "检查是不是按时间取了最新几条，没有按会话分别取",
                    expected=f"{name} 带着自己的最后一条 {cast('ChatMessage', message).id}",
                    actual="、".join(shown_message(last) for last in found),
                )
            )
    expected: list[tuple[object, object | None]] = [
        (empty, None),
        (make_session("ses_0"), late),
        (make_session("ses_5"), middle),
        (make_session("ses_6"), early),
    ]
    expected += [(make_session(f"ses_{n}"), None) for n in range(4, 1, -1)]
    assert_equal(
        "按最近活跃时间排序后再取前 7 条，保留无消息会话，同一时间的消息选较大 ID",
        expected=expected,
        actual=rows,
    )
    if len(received) > 2:
        raise AssertionError(
            explain(
                "最后一条消息应成批获取，检查是否在循环里查数据库",
                expected="最多 2 次查询",
                actual=f"{len(received)} 次查询",
            )
        )
    row_count = sum(count for count, _ in received)
    if row_count > 21 or sum(size for _, size in received) > 40_000:
        raise AssertionError(
            explain(
                "会话 ses_0 有 302 条消息，页面只用最后一条。检查是否把整份历史取回来再挑",
                expected="7 个会话最多取回 21 行（会话加各自的最后一条消息）",
                actual=f"取回 {row_count} 行，共约 {sum(s for _, s in received) // 1000} KB",
            )
        )

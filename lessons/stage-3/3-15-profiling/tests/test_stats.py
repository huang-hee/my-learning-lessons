import asyncio
import gc
from collections.abc import Awaitable, Callable, Iterator, Sequence
from types import ModuleType
from typing import ClassVar, SupportsIndex, overload

from httpx import ASGITransport, AsyncClient
from lesson_kit import assert_equal, assert_raises_async, await_within, import_target


def test_result(stats: ModuleType, source_module: ModuleType, cache_module: ModuleType) -> None:
    """会话字段、统计值、排序与游标翻页保持一致"""

    async def case() -> None:
        source = source_module.make_source(7)
        service = stats.StatsService(source, cache_module.PolicyCache(source))
        cursor = None
        actual = []
        for _ in range(4):
            page = await service.list("alice", limit=2, before=cursor)
            actual.extend(page["sessions"])
            cursor = page["next_cursor"]
        expected = []
        for i in range(6, -1, -1):
            expected.append(
                {
                    "id": f"ses_alice_{i:04}",
                    "title": f"会话 {i}",
                    "created_at": "2026-01-02T00:00:00.000Z",
                    "updated_at": f"2026-01-02T00:00:0{i // 2}.000Z",
                    "message_count": i % 5,
                    "label": None if i % 4 == 0 else "项目" if i % 2 else "资料",
                    "featured": i % 5 >= 1,
                }
            )
        assert_equal("连续查询四页后，会话或统计字段发生变化", expected=expected, actual=actual)
        assert_equal("最后一页的 next_cursor 应为空", expected=None, actual=cursor)
        empty = await service.list("unknown", limit=2)
        assert_equal(
            "没有会话时仍返回列表外层结构",
            expected={"sessions": [], "next_cursor": None},
            actual=empty,
        )

    run(case())


def test_owner(stats: ModuleType, source_module: ModuleType, cache_module: ModuleType) -> None:
    """接口用密钥对应的身份查询会话，无密钥返回 401"""

    async def case() -> None:
        from dev.app import create_app

        source = source_module.make_source(3)
        app = create_app(
            stats.StatsService(source, cache_module.PolicyCache(source)), {"alice-test": "alice"}
        )
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://lesson"
        ) as client:
            unauthorized = await client.get("/api/sessions")
            assert_equal("未认证请求不应得到列表", expected=401, actual=unauthorized.status_code)
            page = await client.get(
                "/api/sessions?owner_id=bob",
                headers={"Authorization": "Bearer alice-test", "X-Request-Id": "rid-15"},
            )
        assert_equal(
            "认证成功应返回 200 和请求号",
            expected=(200, "rid-15"),
            actual=(page.status_code, page.headers.get("x-request-id")),
        )
        assert_equal(
            "请求参数里的 owner_id 不能覆盖密钥对应的身份",
            expected=["ses_alice_0002", "ses_alice_0001", "ses_alice_0000"],
            actual=[row["id"] for row in page.json()["sessions"]],
        )

    run(case())


def test_diagnosis() -> None:
    """写出三处热点的函数名、调用次数和重复原因"""
    diagnosis = import_target("diagnosis")
    expected = {
        "LABEL_LOOKUP": ("same_session", 14175, "repeat_scan"),
        "MESSAGE_READS": ("list_messages", 300, "per_session_query"),
        "POLICY_READS": ("load_policy", 300, "owner_policy_in_loop"),
    }
    for field, answer in expected.items():
        assert_equal(
            f"{field} 应记录 size=100 时三次请求的调用证据与原因代码",
            expected=answer,
            actual=getattr(diagnosis, field),
        )


def test_queries(stats: ModuleType, source_module: ModuleType, cache_module: ModuleType) -> None:
    """每页合批查询一次最新消息统计，同次请求最多读取一次规则"""

    async def check_page(size: int) -> None:
        source = source_module.make_source(size + 1)
        grouped: list[str] = []
        get_counts: Callable[[Sequence[str]], Awaitable[dict[str, int]]] = source.count_messages

        async def count_messages(session_ids: Sequence[str]) -> dict[str, int]:
            grouped.extend(session_ids)
            return await get_counts(session_ids)

        source.count_messages = count_messages
        service = stats.StatsService(source, cache_module.PolicyCache(source))
        page = await service.list("alice", limit=size)
        assert_equal(
            f"页大小为 {size} 时，应调用一次 count_messages 合批查询",
            expected=1,
            actual=source.calls["message_queries"],
        )
        assert_equal(
            "用 count_messages 合批，只传这一页的会话 ID",
            expected=sorted(row["id"] for row in page["sessions"]),
            actual=sorted(grouped),
        )
        assert_equal(
            "每一页最多需要一次规则读取，冷缓存应读取一次",
            expected=1,
            actual=source.calls["load_policy"],
        )
        if size == 1:
            session_id = page["sessions"][0]["id"]
            source.messages[session_id].append("新消息")
            updated = await service.list("alice", limit=size)
            assert_equal(
                "同一页新增消息后再次请求，应查到新的消息条数",
                expected=len(source.messages[session_id]),
                actual=updated["sessions"][0]["message_count"],
            )
            assert_equal(
                "两次请求同一页，都应把本页 ID 传给 count_messages",
                expected=[session_id, session_id],
                actual=grouped,
            )
            assert_equal(
                "两次请求同一页，每次都应重新查一次消息",
                expected=2,
                actual=source.calls["message_queries"],
            )

    async def case() -> None:
        for size in (50, 100, 1):
            await check_page(size)

    run(case())


class ObservedId(str):
    operations: ClassVar[int] = 0

    def __str__(self) -> str:
        # 字符串内容不变，转成 str 后仍能记录比较和哈希。
        return self

    def __eq__(self, other: object) -> bool:
        ObservedId.operations += 1
        return str.__eq__(self, other) is True

    def __hash__(self) -> int:
        ObservedId.operations += 1
        return str.__hash__(self)


class ObservedLabelRows(list[tuple[str, str]]):
    visits: ClassVar[int] = 0

    def __iter__(self) -> Iterator[tuple[str, str]]:
        for row in super().__iter__():
            ObservedLabelRows.visits += 1
            yield row

    @overload
    def __getitem__(self, index: SupportsIndex, /) -> tuple[str, str]: ...

    @overload
    def __getitem__(self, index: slice, /) -> list[tuple[str, str]]: ...

    def __getitem__(
        self, index: SupportsIndex | slice, /
    ) -> tuple[str, str] | list[tuple[str, str]]:
        if isinstance(index, slice):
            rows = super().__getitem__(index)
            ObservedLabelRows.visits += len(rows)
            return rows
        ObservedLabelRows.visits += 1
        return super().__getitem__(index)


def test_growth(stats: ModuleType, source_module: ModuleType, cache_module: ModuleType) -> None:
    """只合批查本页标签，页大小从 50 条增至 100 条时查找操作至多增到 3 倍"""

    async def count(size: int) -> int:
        source = source_module.make_source(size + 1)
        list_labels = source.list_labels
        batches: list[list[str]] = []

        async def label_rows(ids: Sequence[str]) -> list[tuple[str, str]]:
            batches.append(sorted(ids))
            return ObservedLabelRows(
                (ObservedId(session_id), label) for session_id, label in await list_labels(ids)
            )

        source.list_labels = label_rows
        service = stats.StatsService(source, cache_module.PolicyCache(source))
        ObservedId.operations = 0
        ObservedLabelRows.visits = 0
        page = await service.list("alice", limit=size)
        assert_equal("每页只查一次标签", expected=1, actual=len(batches))
        assert_equal(
            "标签查询只传本页的会话 ID，多读的游标探测行不进批次",
            expected=sorted(row["id"] for row in page["sessions"]),
            actual=batches[0],
        )
        return ObservedLabelRows.visits + ObservedId.operations

    async def case() -> None:
        small, large = await count(50), await count(100)
        assert_equal(
            f"每页 50 条时访问标签行、比较或哈希共 {small} 次，100 条时共 {large} 次",
            expected=f"100 条时至多 {3 * small} 次",
            actual=f"100 条时至多 {3 * small} 次" if large <= 3 * small else f"100 条时 {large} 次",
        )

    run(case())


def test_cache_keys(cache_module: ModuleType, source_module: ModuleType) -> None:
    """同一用户规则可以复用，不同用户的规则互不串用"""

    async def case() -> None:
        source = source_module.make_source(1)
        cache = cache_module.PolicyCache(source)
        observed = [await cache.get(owner) for owner in ("alice", "bob", "alice", "bob")]
        assert_equal("交替查两个用户应分别命中自己的规则", expected=[1, 4, 1, 4], actual=observed)
        assert_equal(
            "两个用户的四次交替查询应只读两次数据源", expected=2, actual=source.calls["load_policy"]
        )

    run(case())


def test_expiration(cache_module: ModuleType, source_module: ModuleType) -> None:
    """规则从成功加载起计有效期，命中不续期，到期重新读取"""

    async def case() -> None:
        now = 0.0
        source = source_module.make_source(1)
        load: Callable[[str], Awaitable[str]] = source.load_policy
        loading = asyncio.Event()
        release = asyncio.Event()

        async def delayed(owner: str) -> str:
            loading.set()
            await release.wait()
            return await load(owner)

        source.load_policy = delayed
        cache = cache_module.PolicyCache(source, now=lambda: now, ttl=5)
        first = asyncio.create_task(cache.get("alice"))
        await await_within(loading.wait(), seconds=1, note="首次应从数据源读取规则")
        now = 4.0
        release.set()
        assert_equal("首次读取返回现有规则", expected=1, actual=await first)
        source.policies["alice"] = '{"featured_min": 8}'
        now = 5.0
        assert_equal(
            "首次读取在第 4 秒完成，TTL 为 5 秒，第 5 秒仍应命中",
            expected=1,
            actual=await cache.get("alice"),
        )
        now = 9.0
        assert_equal("命中不续期，第 9 秒应该刷新规则", expected=8, actual=await cache.get("alice"))
        assert_equal("缓存命中不续期", expected=2, actual=source.calls["load_policy"])

    run(case())


def test_capacity(cache_module: ModuleType, source_module: ModuleType) -> None:
    """超出容量时淘汰最久未访问的规则"""

    async def case() -> None:
        source = source_module.make_source(1)
        cache = cache_module.PolicyCache(source, capacity=2, now=lambda: 0.0)
        for owner_id in ("alice", "bob", "alice", "carol", "alice"):
            await cache.get(owner_id)
        assert_equal("刚用过的 alice 仍应命中", expected=3, actual=source.calls["load_policy"])
        await cache.get("bob")
        assert_equal("最久未访问的 bob 应重读", expected=4, actual=source.calls["load_policy"])

    run(case())


def test_concurrent(cache_module: ModuleType, source_module: ModuleType) -> None:
    """同一用户的并发请求合并读取，取消或失败后仍能正常使用"""

    async def case() -> None:
        source = source_module.make_source(1)
        cache = cache_module.PolicyCache(source)
        load: Callable[[str], Awaitable[str]] = source.load_policy
        release = asyncio.Event()
        alice_entered = asyncio.Event()
        bob_entered = asyncio.Event()
        started: list[str] = []

        async def gated(owner: str) -> str:
            started.append(owner)
            if owner == "alice":
                alice_entered.set()
            if owner == "bob":
                bob_entered.set()
            await release.wait()
            return await load(owner)

        late_arrived = asyncio.Event()

        async def join_late() -> int:
            late_arrived.set()
            result: int = await cache.get("alice")
            return result

        source.load_policy = gated
        first = asyncio.create_task(cache.get("alice"))
        await await_within(alice_entered.wait(), seconds=1, note="首个冷请求应开始读取")
        second = asyncio.create_task(cache.get("alice"))
        other = asyncio.create_task(cache.get("bob"))
        try:
            await await_within(
                bob_entered.wait(), seconds=1, note="alice 等待期间 bob 应能开始读取"
            )
            first.cancel()
            await assert_raises_async(asyncio.CancelledError, first, note="取消应结束第一个等待方")
            late = asyncio.create_task(join_late())
            await late_arrived.wait()
        finally:
            release.set()
        observed = await asyncio.gather(second, late, other, return_exceptions=True)
        assert_equal(
            "应隔离第一个等待方的取消，让仍在等待和之后加入的请求读到规则",
            expected=[1, 1, 4],
            actual=observed,
        )
        assert_equal(
            "取消后新来的同键请求仍应复用正在进行的读取，另一键可同时读取",
            expected=["alice", "bob"],
            actual=started,
        )

        source.policies["carol"] = '{"featured_min":"?"}'
        await assert_raises_async(ValueError, cache.get("carol"), note="规则校验失败应继续抛出异常")
        source.policies["carol"] = '{"featured_min":6}'
        assert_equal(
            "失败不能被记成命中，下次请求应重试", expected=6, actual=await cache.get("carol")
        )

    run(case())
    check_abandoned_failure(cache_module, source_module)


def check_abandoned_failure(cache_module: ModuleType, source_module: ModuleType) -> None:
    reported: list[str] = []

    async def case() -> None:
        source = source_module.make_source(1)
        cache = cache_module.PolicyCache(source)
        started = asyncio.Event()
        release = asyncio.Event()
        finished = asyncio.Event()
        source.policies["alice"] = '{"featured_min":6}'

        async def broken_policy(owner: str) -> str:
            if started.is_set():
                result: str = source.policies[owner]
                return result
            started.set()
            try:
                await release.wait()
                return '{"featured_min":"?"}'
            finally:
                finished.set()

        def record_error(_loop: asyncio.AbstractEventLoop, context: dict[str, object]) -> None:
            reported.append(str(context.get("message")))

        asyncio.get_running_loop().set_exception_handler(record_error)
        source.load_policy = broken_policy
        waiter = asyncio.create_task(cache.get("alice"))
        await await_within(started.wait(), seconds=1, note="冷请求应开始读取规则")
        waiter.cancel()
        await assert_raises_async(asyncio.CancelledError, waiter, note="调用方可以取消等待")
        release.set()
        await await_within(finished.wait(), seconds=1, note="已放行的读操作应结束")
        # 让已放行的读取和任务完成回调运行。这里只切换协程，不等待真实时间。
        await asyncio.sleep(0)
        assert_equal(
            "没有等待方的读取失败后，新请求应重试",
            expected=6,
            actual=await cache.get("alice"),
        )

    run(case())
    gc.collect()
    assert_equal(
        "最后一个等待方取消，读取随后失败时，后台任务仍应处理异常",
        expected=[],
        actual=reported,
    )


def run(case: Awaitable[None]) -> None:
    async def limited() -> None:
        await await_within(case, seconds=4, note="列表或缓存操作没有完成")

    asyncio.run(limited())

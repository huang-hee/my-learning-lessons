from __future__ import annotations

import asyncio
import signal
import sys
from datetime import datetime
from pathlib import Path
from types import ModuleType
from typing import TYPE_CHECKING, cast

import psycopg
import pytest
from lesson_kit import (
    assert_equal,
    assert_raises_async,
    await_within,
    explain,
    import_target,
    start_python,
    target_dir,
)
from psycopg.conninfo import make_conninfo

if TYPE_CHECKING:
    from job_store import Document, Job, JobStore, Progress
    from worker import Worker


def check(actual: object, expected: object, *, note: str) -> None:
    assert_equal(note, expected=expected, actual=actual)


@pytest.fixture(scope="session")
def modules() -> tuple[ModuleType, ModuleType]:
    return import_target("job_store"), import_target("worker")


@pytest.fixture
def store(database: str, modules: tuple[ModuleType, ModuleType]) -> JobStore:
    return cast("JobStore", modules[0].JobStore(database, lease_seconds=120))


async def summary(document: str) -> str:
    return f"摘要 {document}"


def query(url: str, sql: str, values: tuple[object, ...] = ()) -> tuple[object, ...]:
    with psycopg.connect(url) as conn:
        cur = conn.execute(sql, values)
        return cur.fetchone() or () if cur.description is not None else ()


def quota(url: str) -> tuple[object, ...]:
    return query(url, "select remaining from quotas where user_id = 'alice'")


async def enqueue(store: JobStore, documents: list[str], *, max_attempts: int = 3) -> int:
    job_id = await await_within(
        store.enqueue("alice", "ses_alpha", documents, max_attempts=max_attempts), seconds=3
    )
    assert job_id is not None, explain("会话存在时入队", expected="任务编号", actual=job_id)
    return job_id


async def claim(store: JobStore) -> Job:
    job = await await_within(store.claim(), seconds=3)
    assert job is not None, explain("领取到期任务", expected="任务和租约", actual=job)
    return job


def child_env(database: str) -> dict[str, str]:
    return {"SUMMARY_TARGET": str(target_dir()), "SUMMARY_DATABASE": database}


def checkpoint(store: JobStore, job_id: int) -> list[tuple[int, str | None]]:
    with psycopg.connect(store.url) as conn:
        cur = conn.cursor()
        cur.execute(
            "select position, summary from job_steps where job_id = %s order by position", (job_id,)
        )
        return cast("list[tuple[int, str | None]]", cur.fetchall())


async def test_resume_after_kill(
    store: JobStore, child_script: Path, tmp_path: Path, modules: tuple[ModuleType, ModuleType]
) -> None:
    """进程被强制结束后，从断点接着处理或汇总已提交的摘要"""
    job_id = await enqueue(store, ["A", "B", "C"])
    with start_python(
        [str(child_script), "once", str(tmp_path / "不打开"), "B"],
        env=child_env(store.url),
        ready=r"(?m)^开始资料 B$|^本次消费结束$",
        ready_timeout=6,
    ) as child:
        check("开始资料 B" in child.stdout, True, note="第一位消费者应进到第二篇")
        check(
            checkpoint(store, job_id),
            [(0, "摘要 A"), (1, None), (2, None)],
            note="强制结束前第一篇应已提交",
        )
        child.kill()
    query(
        store.url,
        "update jobs set lease_until = now() - interval '1 second' where id = %s",
        (job_id,),
    )
    with start_python(
        [str(child_script), "once", str(tmp_path / "不用"), "-"],
        env=child_env(store.url),
        ready=r"(?m)^本次消费结束$",
        ready_timeout=6,
    ) as resumed:
        check(resumed.wait(5), 0, note="第二位消费者应正常退出")
        calls = [line for line in resumed.stdout.splitlines() if line.startswith("开始资料")]
        check(calls, ["开始资料 B", "开始资料 C"], note="恢复时检查实际调用过的资料")
    check(
        query(store.url, "select status, result from jobs where id = %s", (job_id,)),
        ("done", "摘要 A\n摘要 B\n摘要 C"),
        note="三篇摘要按资料顺序汇总",
    )
    check(quota(store.url), (7,), note="三篇资料只扣三份额度")
    await check_finish_after_last_lease(store, modules)


async def check_finish_after_last_lease(
    store: JobStore, modules: tuple[ModuleType, ModuleType]
) -> None:
    complete = await enqueue(store, ["A", "B"], max_attempts=1)
    incomplete = await enqueue(store, ["C"], max_attempts=1)
    cancelled = await enqueue(store, ["D"], max_attempts=1)
    complete_job, incomplete_job, cancelled_job = [await claim(store) for _ in range(3)]
    for position, text in enumerate(["摘要 A", "摘要 B"]):
        check(
            await await_within(store.commit_summary(complete_job, position, text), seconds=3),
            True,
            note="中止前成功保存摘要并扣费",
        )
    query(store.url, "update job_steps set summary = '已有摘要' where job_id = %s", (cancelled,))
    query(
        store.url,
        """
        update jobs set status = 'cancelled', finished_at = clock_timestamp(),
          lease_token = null, lease_until = null where id = %s
        """,
        (cancelled,),
    )
    query(
        store.url,
        "update jobs set lease_until = now() - interval '1 second' where status = 'running'",
    )

    calls: list[str] = []

    async def record(document: str) -> str:
        calls.append(document)
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, record))
    await await_within(worker.run_once(asyncio.Event()), seconds=3)
    check(calls, [], note="尝试次数用尽后不应再次请求模型")
    check(
        query(
            store.url,
            "select status, result, lease_token, lease_until, attempts from jobs where id = %s",
            (complete,),
        ),
        ("done", "摘要 A\n摘要 B", None, None, 1),
        note="只用已有断点完成汇总，释放租约且不增加尝试次数",
    )
    check(
        query(store.url, "select status, result from jobs where id = %s", (incomplete,)),
        ("dead", None),
        note="缺少摘要且次数耗尽的任务仍需标为死信",
    )
    for expired_job in (complete_job, incomplete_job, cancelled_job):
        check(
            await await_within(store.commit_summary(expired_job, 0, "迟到结果"), seconds=3),
            False,
            note="旧持有者不再有权写入或扣费",
        )
    check(
        query(store.url, "select status, result from jobs where id = %s", (cancelled,)),
        ("cancelled", None),
        note="收尾不会复活已取消的任务",
    )
    check(quota(store.url), (5,), note="恢复汇总不重复扣费")
    last_id = await enqueue(store, ["E"], max_attempts=1)
    last_job = await claim(store)
    await await_within(store.commit_summary(last_job, 0, "摘要 E"), seconds=3)
    await await_within(store.fail(last_job, "汇总时连接中断", retry_after=1), seconds=3)
    check(
        query(store.url, "select status, result from jobs where id = %s", (last_id,)),
        ("done", "摘要 E"),
        note="最后一次尝试已提交全部摘要，报告汇总错误时仍能完成本地收尾",
    )
    check(quota(store.url), (4,), note="本地收尾不重复扣最后一篇的额度")


async def test_atomic_checkpoint(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """同一篇资料重复提交只扣一次额度，扣款失败时摘要不会留下"""
    job_id = await enqueue(store, ["A", "B"])
    job = await claim(store)
    await await_within(store.commit_summary(job, 0, "摘要 A"), seconds=3)
    await await_within(
        asyncio.gather(
            store.commit_summary(job, 0, "重复结果一"),
            store.commit_summary(job, 0, "重复结果二"),
        ),
        seconds=3,
    )
    check(quota(store.url), (9,), note="模拟同一篇摘要被并发重放后的额度")
    query(store.url, "update quotas set remaining = 0 where user_id = 'alice'")
    await assert_raises_async(
        modules[0].InsufficientQuota,
        store.commit_summary(job, 1, "摘要 B"),
        note="剩余额度不足",
        seconds=3,
    )
    check(
        checkpoint(store, job_id), [(0, "摘要 A"), (1, None)], note="原摘要保留，无法扣费的摘要回滚"
    )


async def test_stale_lease(store: JobStore) -> None:
    """租约到期或被别人接手后，旧消费者不能写结果"""
    job_id = await enqueue(store, ["A"])
    old = await claim(store)
    query(
        store.url,
        "update jobs set lease_until = now() - interval '1 second' where id = %s",
        (job_id,),
    )
    check(
        await await_within(store.commit_summary(old, 0, "到期结果"), seconds=3),
        False,
        note="租约过期但尚未重新认领时尝试提交",
    )
    new = await claim(store)
    assert new.lease_token != old.lease_token, explain(
        "重新认领", expected="新令牌", actual="旧令牌"
    )
    check(
        await await_within(store.commit_summary(old, 0, "过时结果"), seconds=3),
        False,
        note="重新认领后用旧令牌提交",
    )
    check(quota(store.url), (10,), note="陈旧消费者不能扣费")
    check(checkpoint(store, job_id), [(0, None)], note="陈旧消费者不能留下摘要")
    check(
        await await_within(store.commit_summary(new, 0, "新结果"), seconds=3),
        True,
        note="在新租约下对照",
    )


async def read_progress(store: JobStore, owner_id: str, job_id: int) -> tuple[object, ...] | None:
    row: Progress | None = await await_within(store.progress(owner_id, job_id), seconds=3)
    return None if row is None else (row.status, row.completed, row.total, row.result)


async def test_progress(store: JobStore) -> None:
    """会话所有者能查询已完成篇数、总篇数和最终结果"""
    job_id = await enqueue(store, ["A", "B"])
    check(
        await read_progress(store, "alice", job_id), ("queued", 0, 2, None), note="查询刚入队的任务"
    )
    job = await claim(store)
    await await_within(store.commit_summary(job, 0, "A"), seconds=3)
    check(
        await read_progress(store, "alice", job_id),
        ("running", 1, 2, None),
        note="查询进行到一半的任务",
    )
    check(await read_progress(store, "bob", job_id), None, note="别人的任务不可见")
    check(await read_progress(store, "alice", job_id + 100), None, note="任务不存在")
    await await_within(store.commit_summary(job, 1, "B"), seconds=3)
    await await_within(store.finish(job), seconds=3)
    check(
        await read_progress(store, "alice", job_id), ("done", 2, 2, "A\nB"), note="查询已完成的任务"
    )
    empty = await enqueue(store, [])
    check(
        await read_progress(store, "alice", empty),
        ("queued", 0, 0, None),
        note="没有资料时总篇数应为零",
    )


async def test_heartbeat(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """处理整个任务期间，消费者会续租"""
    job_id = await enqueue(store, ["A"])
    job = await claim(store)
    sql = "select lease_until from jobs where id = %s"
    old_until = cast("datetime", query(store.url, sql, (job_id,))[0])
    called, resume = asyncio.Event(), asyncio.Event()

    async def delayed(document: str) -> str:
        called.set()
        await resume.wait()
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, delayed, heartbeat=0.02))
    task = asyncio.create_task(worker.process(job, asyncio.Event()))

    async def wait_for_renewal() -> None:
        await called.wait()
        while cast("datetime", query(store.url, sql, (job_id,))[0]) <= old_until:
            await asyncio.sleep(0.02)

    try:
        try:
            await asyncio.wait_for(wait_for_renewal(), timeout=2)
        except TimeoutError:
            pytest.fail(
                explain(
                    "模型还没返回时，检查是否继续等待原任务并用当前令牌续租",
                    expected="2 秒内观察到租期延长",
                    actual="数据库中的租期没有延长",
                ),
                pytrace=False,
            )
        check(
            await await_within(store.claim(), seconds=3),
            None,
            note="健康的租约不应被另一消费者领取",
        )
    finally:
        resume.set()
        await await_within(task, seconds=4)

    documents = [str(i) for i in range(12)]
    query(store.url, "update quotas set remaining = 20 where user_id = 'alice'")
    short_store = cast("JobStore", modules[0].JobStore(store.url, lease_seconds=1.6))
    short_job_id = await enqueue(short_store, documents, max_attempts=1)
    short_job = await claim(short_store)
    original_lease = query(store.url, sql, (short_job_id,))
    leases: list[tuple[object, ...]] = []
    calls: list[str] = []

    async def short(document: str) -> str:
        calls.append(document)
        leases.append(query(store.url, sql, (short_job_id,)))
        await asyncio.sleep(0.2)
        return await summary(document)

    # 单篇小于心跳间隔，整批大于初始租期。
    worker = cast("Worker", modules[1].Worker(short_store, short, heartbeat=0.85))
    await await_within(worker.process(short_job, asyncio.Event()), seconds=12)
    check(
        any(lease != original_lease for lease in leases),
        True,
        note="每一篇都先于心跳返回时，整次领取仍应至少续租一次",
    )
    check(
        query(store.url, "select status from jobs where id = %s", (short_job_id,)),
        ("done",),
        note="一次领取完成整批短篇摘要",
    )
    check(calls, documents, note="每篇只调用一次，快速返回也不应重做模型请求")


async def test_retry_and_dead(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """模型失败后退避重试，用尽尝试次数后进入死信"""
    job_id = await enqueue(store, ["A"], max_attempts=9)
    # 从第 5 次领取检查退避倍增和上限，通过推进数据库的 run_at 跳过实际等待。
    query(store.url, "update jobs set attempts = 4 where id = %s", (job_id,))

    async def broken(_: str) -> str:
        raise ConnectionError("模拟模型服务连接失败")

    worker = cast("Worker", modules[1].Worker(store, broken))
    for delay in (16, 32, 64, 64):
        (started_at,) = query(store.url, "select clock_timestamp()")
        await await_within(worker.run_once(asyncio.Event()), seconds=3)
        status, released, valid_delay, seconds_left = query(
            store.url,
            """
            select status, lease_token is null,
              run_at between %s + %s * interval '1 second'
                and clock_timestamp() + %s * interval '1 second',
              round(extract(epoch from run_at - clock_timestamp()), 2)
            from jobs where id = %s
            """,
            (started_at, delay, delay, job_id),
        )
        check((status, released), ("queued", True), note="失败后释放租约并重新排队")
        assert valid_delay, explain(
            "检查指数退避，每次翻倍，最长 64 秒",
            expected=f"等待 {delay} 秒",
            actual=f"距下次允许领取还有 {seconds_left} 秒",
        )
        check(await await_within(store.claim(), seconds=3), None, note="退避未到点时没有任务可领")
        query(
            store.url,
            "update jobs set run_at = now() - interval '1 second' where id = %s",
            (job_id,),
        )
    await await_within(worker.run_once(asyncio.Event()), seconds=3)
    check(
        query(
            store.url, "select status, finished_at is not null from jobs where id = %s", (job_id,)
        ),
        ("dead", True),
        note="最后一次尝试仍然报错",
    )
    check(await await_within(store.claim(), seconds=3), None, note="死信不能再被领走")
    check(quota(store.url), (10,), note="报错前没有任何摘要提交，不扣额度")


@pytest.mark.skipif(sys.platform == "win32", reason="本题测试 POSIX SIGTERM")
async def test_sigterm(
    store: JobStore,
    child_script: Path,
    tmp_path: Path,
    modules: tuple[ModuleType, ModuleType],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """收到 SIGTERM 后保存当前篇，交回任务并退出"""
    job_id = await enqueue(store, ["A", "B"], max_attempts=1)
    gate = tmp_path / "可以返回"
    with start_python(
        [str(child_script), "serve", str(gate), "A"],
        env=child_env(store.url),
        ready=r"(?m)^开始资料 A$",
        ready_timeout=6,
    ) as child:
        child.send_signal(signal.SIGTERM)
        # 信号处理器设置事件后，才允许模型给出当前篇的结果。
        try:
            child.wait_for(r"(?m)^收到退出信号$", timeout=5)
        finally:
            gate.touch()
        check(child.wait(5), 0, note="保存断点后正常退出")
        check("开始资料 B" in child.stdout, False, note="退出时不能再开启第二篇")
    check(checkpoint(store, job_id), [(0, "摘要 A"), (1, None)], note="正在执行的一篇应已提交")
    worker = cast("Worker", modules[1].Worker(store, summary))
    check(
        await await_within(worker.run_once(asyncio.Event()), seconds=3),
        True,
        note="无需等租约到期即可接手，正常交回不消耗尝试次数",
    )
    check(
        await read_progress(store, "alice", job_id),
        ("done", 2, 2, "摘要 A\n摘要 B"),
        note="第二个消费者完成后可以读取汇总",
    )

    stopping = asyncio.Event()
    new_job = await enqueue(store, ["C"], max_attempts=1)
    next_document = store.next_document

    async def next_document_then_stop(job_id: int) -> Document | None:
        item = await next_document(job_id)
        stopping.set()
        return item

    calls: list[str] = []

    async def record(document: str) -> str:
        calls.append(document)
        return await summary(document)

    monkeypatch.setattr(store, "next_document", next_document_then_stop)
    worker = cast("Worker", modules[1].Worker(store, record))
    await await_within(worker.run_once(stopping), seconds=3)
    check(calls, [], note="查询下一篇期间收到停止信号，不能开启新模型调用")
    check(
        await read_progress(store, "alice", new_job),
        ("queued", 0, 1, None),
        note="尚未开始当前篇就停止时，交回任务",
    )


async def test_cancel(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """会话所有者能取消排队中或执行中的任务，正在执行的结果不会再入库"""
    queued = await enqueue(store, ["Q"])
    check(
        await await_within(store.cancel("bob", queued), seconds=3), False, note="别人不能取消任务"
    )
    check(
        await await_within(store.cancel("alice", queued), seconds=3), True, note="取消排队中的任务"
    )
    check(await await_within(store.claim(), seconds=3), None, note="取消后即使任务已到点也不能领取")
    job_id = await enqueue(store, ["A", "B"])
    job = await claim(store)
    await await_within(store.commit_summary(job, 0, "摘要 A"), seconds=3)
    called, resume = asyncio.Event(), asyncio.Event()

    async def delayed(document: str) -> str:
        called.set()
        await resume.wait()
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, delayed))
    task = asyncio.create_task(worker.process(job, asyncio.Event()))
    try:
        await await_within(called.wait(), seconds=5)
        check(
            await await_within(store.cancel("alice", job_id), seconds=3),
            True,
            note="正在生成第二篇时取消任务",
        )
    finally:
        resume.set()
        await await_within(task, seconds=4)
    check(
        checkpoint(store, job_id), [(0, "摘要 A"), (1, None)], note="已提交篇保留，迟到结果不落库"
    )
    check(quota(store.url), (9,), note="取消不能多扣或退回已提交篇的额度")
    check(
        await read_progress(store, "alice", job_id),
        ("cancelled", 1, 2, None),
        note="取消后依然可查询已提交篇数",
    )
    check(
        await await_within(store.cancel("alice", job_id), seconds=3),
        False,
        note="已经终结的状态不能再改",
    )
    await check_cancel_while_committing(store, modules)

    blocked_id = await enqueue(store, ["等待中的模型"])
    blocked_job = await claim(store)
    entered, finished = asyncio.Event(), asyncio.Event()

    async def blocked(_: str) -> str:
        entered.set()
        try:
            await asyncio.Future[None]()
        finally:
            finished.set()
        raise AssertionError("等待中的模型应被取消")

    worker = cast("Worker", modules[1].Worker(store, blocked, heartbeat=0.02))
    blocked_task = asyncio.create_task(worker.process(blocked_job, asyncio.Event()))
    before_quota = quota(store.url)
    try:
        await await_within(entered.wait(), seconds=2)
        check(
            await await_within(store.cancel("alice", blocked_id), seconds=3),
            True,
            note="模型不会主动返回时取消任务",
        )
        try:
            await asyncio.wait_for(blocked_task, timeout=3)
        except TimeoutError:
            pytest.fail(
                explain(
                    "取消落库后应在续租失败时清理模型",
                    expected="消费函数在模型未返回时结束",
                    actual="3 秒后还在等待模型",
                ),
                pytrace=False,
            )
        check(finished.is_set(), True, note="退出处理前应等待模型协程完成取消清理")
        check(
            await read_progress(store, "alice", blocked_id),
            ("cancelled", 0, 1, None),
            note="完成清理后任务保持取消，摘要未写入",
        )
        check(quota(store.url), before_quota, note="清理等待中的模型不会扣费")
    finally:
        blocked_task.cancel()
        await asyncio.gather(blocked_task, return_exceptions=True)


async def check_cancel_while_committing(
    store: JobStore, modules: tuple[ModuleType, ModuleType]
) -> None:
    job_id = await enqueue(store, ["正要提交"])
    current = await claim(store)
    before_quota = quota(store.url)
    writer_name = "lesson_313_commit"
    cancel_name = "lesson_313_cancel"
    writer = cast(
        "JobStore", modules[0].JobStore(make_conninfo(store.url, application_name=writer_name))
    )
    canceller = cast(
        "JobStore", modules[0].JobStore(make_conninfo(store.url, application_name=cancel_name))
    )

    async def finished_or_waiting(task: asyncio.Task[bool], name: str) -> None:
        while not task.done():
            (waiting,) = query(
                store.url,
                "select exists (select 1 from pg_stat_activity "
                "where application_name = %s and wait_event_type = 'Lock')",
                (name,),
            )
            if waiting:
                return
            await asyncio.sleep(0.02)

    tasks: list[asyncio.Task[bool]] = []
    try:
        async with await psycopg.AsyncConnection.connect(store.url) as gate:
            await gate.execute("select 1 from job_steps where job_id = %s for update", (job_id,))
            commit_task = asyncio.create_task(writer.commit_summary(current, 0, "正要提交"))
            tasks.append(commit_task)
            await await_within(finished_or_waiting(commit_task, writer_name), seconds=3)
            cancel_task = asyncio.create_task(canceller.cancel("alice", job_id))
            tasks.append(cancel_task)
            await await_within(finished_or_waiting(cancel_task, cancel_name), seconds=3)
            cancelled_first = cancel_task.done() and cancel_task.result()
        await await_within(asyncio.gather(*tasks), seconds=3)
        if cancelled_first:
            check(
                await read_progress(store, "alice", job_id),
                ("cancelled", 0, 1, None),
                note="取消在提交解除阻塞前已落库，迟到的摘要不能写入",
            )
            check(quota(store.url), before_quota, note="先落库的取消也禁止迟到扣费")
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

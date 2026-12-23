from __future__ import annotations

import asyncio
import random
import signal
import sys
import time
import traceback
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from types import ModuleType
from typing import TYPE_CHECKING, cast

import psycopg
import pytest
from lesson_kit import (
    PythonProcess,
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


# 单次操作的上限。操作本身只要几毫秒，留足余量给很忙的机器
TIME_LIMIT = 15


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


def quota(url: str) -> str:
    (remaining,) = query(url, "select remaining from quotas where user_id = 'alice'")
    return f"额度还剩 {remaining} 份"


def job_state(url: str, job_id: int) -> str:
    status, released, attempts = query(
        url, "select status, lease_token is null, attempts from jobs where id = %s", (job_id,)
    )
    return f"状态 {status}，租约{'已释放' if released else '还在'}，领取过 {attempts} 次"


def outcome(url: str, job_id: int) -> str:
    status, result = query(url, "select status, result from jobs where id = %s", (job_id,))
    return f"状态 {status}，{shown_result(result)}"


def shown_result(result: object) -> str:
    return "没有汇总" if result is None else "汇总：" + str(result).replace("\n", "、")


async def enqueue(store: JobStore, documents: list[str], *, max_attempts: int = 3) -> int:
    job_id = await await_within(
        store.enqueue("alice", "ses_alpha", documents, max_attempts=max_attempts),
        seconds=TIME_LIMIT,
    )
    assert job_id is not None, explain("会话存在时入队", expected="任务编号", actual=job_id)
    return job_id


async def claim(store: JobStore) -> Job:
    job = await await_within(store.claim(), seconds=TIME_LIMIT)
    assert job is not None, explain("领取到期任务", expected="任务和租约", actual=job)
    return job


def child_env(database: str) -> dict[str, str]:
    return {"SUMMARY_TARGET": str(target_dir()), "SUMMARY_DATABASE": database}


def checkpoint(store: JobStore, job_id: int) -> str:
    with psycopg.connect(store.url) as conn:
        rows = conn.execute(
            "select position, summary from job_steps where job_id = %s order by position", (job_id,)
        ).fetchall()
    return "；".join(f"第 {position + 1} 篇：{text or '未完成'}" for position, text in rows)


def failure_of(child: PythonProcess) -> str:
    printed = child.stdout.split("\n")[:-1]
    errors = [line for line in child.stderr.splitlines() if line.strip()]
    ended = "还在运行" if child.returncode is None else f"已经退出，退出码 {child.returncode}"
    # 反复做同一篇的写法会打印上万行，只留开头几行
    shown = "、".join(printed[:6]) or "无"
    if len(printed) > 6:
        shown += f"……一共 {len(printed)} 行"
    return f"{ended}，打印过：{shown}" + (f"，最后的报错：{errors[-1].strip()}" if errors else "")


def wait_line(child: PythonProcess, *lines: str, doing: str) -> None:
    """等子进程打印出其中一行。"""
    deadline = time.monotonic() + TIME_LIMIT
    while not set(lines) & set(child.stdout.splitlines()):
        if child.returncode is not None or time.monotonic() > deadline:
            if set(lines) & set(child.stdout.splitlines()):
                return
            raise AssertionError(
                explain(
                    doing,
                    expected=f"{TIME_LIMIT} 秒内打印「{'」或「'.join(lines)}」",
                    actual=failure_of(child),
                )
            )
        time.sleep(0.02)


def wait_exit(child: PythonProcess, *, doing: str) -> None:
    """等子进程自己退出，退出码应为 0。"""
    deadline = time.monotonic() + TIME_LIMIT
    while child.returncode is None and time.monotonic() < deadline:
        time.sleep(0.02)
    if child.returncode != 0:
        raise AssertionError(
            explain(doing, expected=f"{TIME_LIMIT} 秒内正常退出", actual=failure_of(child))
        )
    child.wait(TIME_LIMIT)


async def test_resume_after_kill(
    store: JobStore, child_script: Path, tmp_path: Path, modules: tuple[ModuleType, ModuleType]
) -> None:
    """进程被强制结束后，从断点接着处理或汇总已提交的摘要"""
    job_id = await enqueue(store, ["A", "B", "C"])
    with start_python(
        [str(child_script), "once", str(tmp_path / "不打开"), "B"],
        env=child_env(store.url),
    ) as child:
        doing = "三篇资料，第一位消费者处理完 A 应接着处理 B"
        wait_line(child, "开始资料 B", "本次消费结束", doing=doing)
        if "开始资料 B" not in child.stdout:
            raise AssertionError(explain(doing, expected="开始资料 B", actual=failure_of(child)))
        check(
            checkpoint(store, job_id),
            "第 1 篇：摘要 A；第 2 篇：未完成；第 3 篇：未完成",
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
    ) as resumed:
        wait_exit(resumed, doing="租约到期后，第二位消费者接手并做完")
        calls = [line for line in resumed.stdout.splitlines() if line.startswith("开始资料")]
        check(calls, ["开始资料 B", "开始资料 C"], note="恢复时检查实际调用过的资料")
    check(
        outcome(store.url, job_id),
        "状态 done，汇总：摘要 A、摘要 B、摘要 C",
        note="三篇摘要按资料顺序汇总",
    )
    check(quota(store.url), "额度还剩 7 份", note="原有 10 份，三篇资料只扣三份")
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
            await await_within(
                store.commit_summary(complete_job, position, text), seconds=TIME_LIMIT
            ),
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
    await await_within(worker.run_once(asyncio.Event()), seconds=TIME_LIMIT)
    check(calls, [], note="尝试次数用尽后不应再次请求模型")
    check(
        outcome(store.url, complete),
        "状态 done，汇总：摘要 A、摘要 B",
        note="两篇都已提交、次数用尽的任务，只用已有断点完成汇总",
    )
    check(
        job_state(store.url, complete),
        "状态 done，租约已释放，领取过 1 次",
        note="完成汇总时释放租约，不增加领取次数",
    )
    check(
        outcome(store.url, incomplete),
        "状态 dead，没有汇总",
        note="缺少摘要且次数耗尽的任务仍需标为死信",
    )
    for expired_job in (complete_job, incomplete_job, cancelled_job):
        check(
            await await_within(
                store.commit_summary(expired_job, 0, "迟到结果"), seconds=TIME_LIMIT
            ),
            False,
            note="旧持有者不再有权写入或扣费",
        )
    check(
        outcome(store.url, cancelled),
        "状态 cancelled，没有汇总",
        note="收尾不会复活已取消的任务",
    )
    check(quota(store.url), "额度还剩 5 份", note="恢复汇总不重复扣费")
    last_id = await enqueue(store, ["E"], max_attempts=1)
    last_job = await claim(store)
    await await_within(store.commit_summary(last_job, 0, "摘要 E"), seconds=TIME_LIMIT)
    await await_within(store.fail(last_job, "汇总时连接中断", retry_after=1), seconds=TIME_LIMIT)
    check(
        outcome(store.url, last_id),
        "状态 done，汇总：摘要 E",
        note="最后一次尝试已提交全部摘要，报告汇总错误时仍能完成本地收尾",
    )
    check(quota(store.url), "额度还剩 4 份", note="本地收尾不重复扣最后一篇的额度")


async def test_atomic_checkpoint(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """同一篇资料重复提交只扣一次额度，扣款失败时摘要不会留下"""
    job_id = await enqueue(store, ["A", "B"])
    job = await claim(store)
    await await_within(store.commit_summary(job, 0, "摘要 A"), seconds=TIME_LIMIT)
    await await_within(
        asyncio.gather(
            store.commit_summary(job, 0, "重复结果一"),
            store.commit_summary(job, 0, "重复结果二"),
        ),
        seconds=TIME_LIMIT,
    )
    check(quota(store.url), "额度还剩 9 份", note="原有 10 份，同一篇摘要提交了三次")
    query(store.url, "update quotas set remaining = 0 where user_id = 'alice'")
    await assert_raises_async(
        modules[0].InsufficientQuota,
        store.commit_summary(job, 1, "摘要 B"),
        note="剩余额度不足",
        seconds=TIME_LIMIT,
    )
    check(
        checkpoint(store, job_id),
        "第 1 篇：摘要 A；第 2 篇：未完成",
        note="原摘要保留，无法扣费的摘要回滚",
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
        await await_within(store.commit_summary(old, 0, "到期结果"), seconds=TIME_LIMIT),
        False,
        note="租约过期但尚未重新认领时尝试提交，commit_summary 应返回 False",
    )
    new = await claim(store)
    assert new.lease_token != old.lease_token, explain(
        "重新认领", expected="新令牌", actual="旧令牌"
    )
    check(
        await await_within(store.commit_summary(old, 0, "过时结果"), seconds=TIME_LIMIT),
        False,
        note="重新认领后用旧令牌提交，commit_summary 应返回 False",
    )
    check(quota(store.url), "额度还剩 10 份", note="陈旧消费者不能扣费")
    check(checkpoint(store, job_id), "第 1 篇：未完成", note="陈旧消费者不能留下摘要")
    check(
        await await_within(store.commit_summary(new, 0, "新结果"), seconds=TIME_LIMIT),
        True,
        note="对照：拿着新令牌提交，commit_summary 应返回 True",
    )


async def read_progress(store: JobStore, owner_id: str, job_id: int) -> str:
    row: Progress | None = await await_within(store.progress(owner_id, job_id), seconds=TIME_LIMIT)
    if row is None:
        return "查不到"
    return f"状态 {row.status}，完成 {row.completed}/{row.total} 篇，{shown_result(row.result)}"


async def test_progress(store: JobStore) -> None:
    """会话所有者能查询已完成篇数、总篇数和最终结果"""
    job_id = await enqueue(store, ["A", "B"])
    check(
        await read_progress(store, "alice", job_id),
        "状态 queued，完成 0/2 篇，没有汇总",
        note="查询刚入队的任务",
    )
    job = await claim(store)
    await await_within(store.commit_summary(job, 0, "A"), seconds=TIME_LIMIT)
    check(
        await read_progress(store, "alice", job_id),
        "状态 running，完成 1/2 篇，没有汇总",
        note="查询进行到一半的任务",
    )
    check(await read_progress(store, "bob", job_id), "查不到", note="别人的任务不可见")
    check(await read_progress(store, "alice", job_id + 100), "查不到", note="任务不存在")
    await await_within(store.commit_summary(job, 1, "B"), seconds=TIME_LIMIT)
    await await_within(store.finish(job), seconds=TIME_LIMIT)
    check(
        await read_progress(store, "alice", job_id),
        "状态 done，完成 2/2 篇，汇总：A、B",
        note="查询已完成的任务",
    )
    empty = await enqueue(store, [])
    check(
        await read_progress(store, "alice", empty),
        "状态 queued，完成 0/0 篇，没有汇总",
        note="没有资料时总篇数应为零",
    )


async def test_heartbeat(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """处理整个任务期间，消费者会续租，一次续租失败不放弃任务"""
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
            await asyncio.wait_for(wait_for_renewal(), timeout=8)
        except TimeoutError:
            raise AssertionError(
                explain(
                    "模型还没返回时，检查是否继续等待原任务并用当前令牌续租",
                    expected="8 秒内观察到租期延长",
                    actual="数据库中的租期没有延长",
                )
            ) from None
        check(
            await await_within(store.claim(), seconds=TIME_LIMIT),
            None,
            note="健康的租约不应被另一消费者领取",
        )
    finally:
        resume.set()
        await await_within(task, seconds=TIME_LIMIT)

    # 每篇只要 0.1 秒，单看一篇等不到 0.6 秒的心跳；整批 1.2 秒以上，应当续租过。
    # 租约放得很长，机器再忙也不会到期，只看 lease_until 有没有往后推。
    documents = [str(i) for i in range(12)]
    query(store.url, "update quotas set remaining = 20 where user_id = 'alice'")
    batch_id = await enqueue(store, documents, max_attempts=1)
    batch_job = await claim(store)
    original_lease = query(store.url, sql, (batch_id,))
    leases: list[tuple[object, ...]] = []
    calls: list[str] = []

    async def short(document: str) -> str:
        calls.append(document)
        await asyncio.sleep(0.1)
        leases.append(query(store.url, sql, (batch_id,)))
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, short, heartbeat=0.6))
    await await_within(worker.process(batch_job, asyncio.Event()), seconds=40)
    check(
        "续过租" if any(lease != original_lease for lease in leases) else "一次也没有续租",
        "续过租",
        note="12 篇各 0.1 秒，心跳 0.6 秒，单看哪一篇都等不到心跳，整次领取仍应至少续租一次",
    )
    check(
        job_state(store.url, batch_id),
        "状态 done，租约已释放，领取过 1 次",
        note="一次领取完成整批短篇摘要",
    )
    check(calls, documents, note="每篇只调用一次，快速返回也不应重做模型请求")
    await check_renewal_blip(store, modules)


async def check_renewal_blip(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """第一次续租时数据库连不上，第二次恢复。模型等到第二次续租之后才返回。"""
    blip_id = await enqueue(store, ["K"])
    job = await claim(store)
    renewals: list[int] = []
    recovered = asyncio.Event()
    calls: list[str] = []
    real_renew = store.renew

    async def flaky_renew(current: Job) -> bool:
        renewals.append(len(renewals) + 1)
        if len(renewals) == 1:
            raise psycopg.OperationalError("判题模拟：续租时数据库连不上")
        kept = await real_renew(current)
        recovered.set()
        return kept

    async def patient(document: str) -> str:
        calls.append(document)
        await asyncio.wait_for(recovered.wait(), TIME_LIMIT)
        return await summary(document)

    # 别的用例还要用 store，换一个实例来模拟
    flaky = cast("JobStore", modules[0].JobStore(store.url, lease_seconds=120))
    flaky.renew = flaky_renew  # type: ignore[assignment, method-assign]
    worker = cast("Worker", modules[1].Worker(flaky, patient, heartbeat=0.02))
    note = "续租时数据库断了一下，租约还没到期，下一次续租又成功了。模型还在处理，不应丢掉它"
    try:
        await await_within(worker.process(job, asyncio.Event()), seconds=40)
    except psycopg.OperationalError:
        raise AssertionError(
            explain(
                note,
                expected="等下一次心跳，任务照常做完",
                actual="process() 抛出了 OperationalError",
            )
        ) from None
    check(job_state(store.url, blip_id), "状态 done，租约已释放，领取过 1 次", note=note)
    check(calls, ["K"], note="续租断了一下，模型只应调用一次")


async def test_retry_and_dead(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """模型失败后退避重试，用尽尝试次数后进入死信"""
    job_id = await enqueue(store, ["A"], max_attempts=20)

    async def broken(_: str) -> str:
        raise ConnectionError("模拟模型服务连接失败")

    async def too_slow(_: str) -> str:
        raise TimeoutError("判题模拟：模型一直没有返回")

    async def deadlocked_commit(job: Job, position: int, summary: str) -> bool:
        raise psycopg.errors.DeadlockDetected("判题模拟：数据库检测到死锁")

    locked_store = cast("JobStore", modules[0].JobStore(store.url, lease_seconds=120))
    locked_store.commit_summary = deadlocked_commit  # type: ignore[method-assign]
    worker = cast("Worker", modules[1].Worker(store, broken))

    async def wait_after_failure(
        attempt: int, *, worker: Worker = worker, scene: str = "模型服务连接失败"
    ) -> float:
        """直接改库，让下一次领取就是第 attempt 次，返回失败后排到多少秒以后。"""
        query(
            store.url,
            "update jobs set attempts = %s, run_at = now() - interval '1 second' where id = %s",
            (attempt - 1, job_id),
        )
        (started_at,) = query(store.url, "select clock_timestamp()")
        await await_within(worker.run_once(asyncio.Event()), seconds=TIME_LIMIT)
        status, released, longest, shortest = query(
            store.url,
            """
            select status, lease_token is null,
              extract(epoch from run_at - %s)::float,
              extract(epoch from run_at - clock_timestamp())::float
            from jobs where id = %s
            """,
            (started_at, job_id),
        )
        check(
            f"状态 {status}，租约{'已释放' if released else '还在'}",
            "状态 queued，租约已释放",
            note=f"{scene}，还有次数，应释放租约并重新排队",
        )
        limit = min(2 ** (attempt - 1), 64)
        assert isinstance(longest, float) and isinstance(shortest, float)
        if longest < 0 or shortest > limit:
            raise AssertionError(
                explain(
                    f"第 {attempt} 次领取失败后的等待上限：从 1 秒开始翻倍，最多 64 秒，"
                    "抖动只往短里减",
                    expected=f"最多等 {limit} 秒",
                    actual=f"距下次允许领取还有 {shortest:.1f} 秒",
                )
            )
        return max(shortest, 0)

    for attempt in (1, 2, 3, 9):
        await wait_after_failure(attempt)
    # 别的临时错误也要重试：漏列哪一种，遇到它的任务就直接进死信
    others = [
        ("模型一直没有返回，抛出 TimeoutError", store, too_slow),
        ("提交摘要时抛出 psycopg.errors.DeadlockDetected", locked_store, summary),
    ]
    for scene, broken_store, model in others:
        other = cast("Worker", modules[1].Worker(broken_store, model))
        await wait_after_failure(1, worker=other, scene=scene)
    # 抖动可能取 0 到上限之间的任何值，只看 12 次里最长的一次：上限 64 秒时，
    # 每次都不到 16 秒的机会约为一千七百万分之一。
    waits = [await wait_after_failure(7) for _ in range(12)]
    if max(waits) <= 16:
        raise AssertionError(
            explain(
                "第 7 次领取失败后的等待上限是 64 秒，连看 12 次，检查等待有没有随失败次数变长",
                expected="最长的一次超过 16 秒",
                actual=f"最长的一次只有 {max(waits):.1f} 秒",
            )
        )
    query(
        store.url,
        "update jobs set run_at = clock_timestamp() + interval '60 seconds' where id = %s",
        (job_id,),
    )
    check(
        await await_within(store.claim(), seconds=TIME_LIMIT), None, note="退避没到点时领不到任务"
    )
    query(
        store.url,
        "update jobs set attempts = 19, run_at = now() - interval '1 second' where id = %s",
        (job_id,),
    )
    await await_within(worker.run_once(asyncio.Event()), seconds=TIME_LIMIT)
    check(
        query(
            store.url,
            "select status || case when finished_at is null then '，没有' else '，有' end "
            "|| '结束时间' from jobs where id = %s",
            (job_id,),
        )[0],
        "dead，有结束时间",
        note="最后一次尝试仍然报错，标为死信",
    )
    check(await await_within(store.claim(), seconds=TIME_LIMIT), None, note="死信不能再被领走")
    check(quota(store.url), "额度还剩 10 份", note="报错前没有任何摘要提交，不扣额度")


async def test_permanent_failure(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """额度不足或模型明确拒绝时，直接进入死信，不再调用模型"""
    calls: list[str] = []

    async def model(document: str) -> str:
        calls.append(document)
        if document == "违规内容":
            raise modules[0].PermanentFailure("模型拒绝处理这份资料")
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, model))

    async def run_until_idle(job_id: int) -> None:
        """每次失败后把退避拨到现在，最多领三轮。"""
        for _ in range(3):
            await await_within(worker.run_once(asyncio.Event()), seconds=TIME_LIMIT)
            query(
                store.url,
                "update jobs set run_at = now() - interval '1 second' where id = %s",
                (job_id,),
            )

    query(store.url, "update quotas set remaining = 0 where user_id = 'alice'")
    broke = await enqueue(store, ["A", "B"])
    await run_until_idle(broke)
    if len(calls) > 1:
        raise AssertionError(
            explain(
                "余额是 0，任务还有 3 次尝试机会。每次重试都先付一次模型费用，再发现扣不了额度",
                expected="模型最多被调用 1 次",
                actual=f"模型被调用了 {len(calls)} 次",
            )
        )
    check(
        job_state(store.url, broke),
        "状态 dead，租约已释放，领取过 1 次",
        note="余额不足时第一次领取就标为死信并释放租约",
    )

    query(store.url, "update quotas set remaining = 1 where user_id = 'alice'")
    calls.clear()
    partial = await enqueue(store, ["C", "D"])
    await run_until_idle(partial)
    check(
        checkpoint(store, partial),
        "第 1 篇：摘要 C；第 2 篇：未完成",
        note="余额够付的那一篇照常保存",
    )
    check(calls.count("C"), 1, note="已经保存的一篇不重做")
    check(outcome(store.url, partial), "状态 dead，没有汇总", note="余额用完后，剩下的一篇不再重试")

    query(store.url, "update quotas set remaining = 5 where user_id = 'alice'")
    calls.clear()
    rejected = await enqueue(store, ["违规内容", "E"])
    await run_until_idle(rejected)
    check(calls, ["违规内容"], note="模型抛出 PermanentFailure 后，同样的内容不再发第二次")
    check(
        job_state(store.url, rejected),
        "状态 dead，租约已释放，领取过 1 次",
        note="模型明确拒绝时直接标为死信",
    )
    check(quota(store.url), "额度还剩 5 份", note="被拒绝的资料不扣额度")


async def test_program_error(
    store: JobStore,
    modules: tuple[ModuleType, ModuleType],
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """遇到没有预料到的程序错误时，模型只调用一次，进死信并留下堆栈"""
    calls: list[str] = []

    async def broken_parser(document: str) -> str:
        calls.append(document)
        raise KeyError("判题模拟：响应里没有 summary 这个字段")

    async def model(document: str) -> str:
        calls.append(document)
        return await summary(document)

    broken_store = cast("JobStore", modules[0].JobStore(store.url, lease_seconds=120))

    async def misspelled_commit(job: Job, position: int, summary: str) -> bool:
        async with await psycopg.AsyncConnection.connect(store.url) as conn:
            await conn.execute(
                "update job_steps set sumary = %s where job_id = %s", (summary, job.id)
            )
        return True

    broken_store.commit_summary = misspelled_commit  # type: ignore[method-assign]
    scenes = [
        ("解析模型响应时取错了字段", store, broken_parser, "KeyError", "没有 summary 这个字段"),
        ("保存摘要的 SQL 写错了列名", broken_store, model, "UndefinedColumn", "sumary"),
    ]
    for scene, broken, summarize, name, message in scenes:
        calls.clear()
        caplog.clear()
        capsys.readouterr()
        job_id = await enqueue(store, ["A"])
        worker = cast("Worker", modules[1].Worker(broken, summarize))
        for _ in range(3):
            try:
                await await_within(worker.run_once(asyncio.Event()), seconds=TIME_LIMIT)
            except (KeyError, psycopg.ProgrammingError) as error:
                raise AssertionError(
                    explain(
                        f"{scene}。异常从 run_once() 抛了出来，消费者会退出，别的任务也没人处理",
                        expected="记下堆栈，把这个任务标为死信，继续领别的任务",
                        actual=describe_failure(error),
                    )
                ) from None
            query(
                store.url,
                "update jobs set run_at = now() - interval '1 second' where id = %s",
                (job_id,),
            )
        if len(calls) != 1:
            raise AssertionError(
                explain(
                    f"{scene}，任务还有 3 次尝试机会。程序不改，重试多少次都一样",
                    expected="模型只被调用 1 次",
                    actual=f"模型被调用了 {len(calls)} 次",
                )
            )
        check(
            job_state(store.url, job_id),
            "状态 dead，租约已释放，领取过 1 次",
            note=f"{scene}，第一次就进死信",
        )
        (last_error,) = query(store.url, "select last_error from jobs where id = %s", (job_id,))
        if name not in str(last_error) or message not in str(last_error):
            raise AssertionError(
                explain(
                    f"{scene}，看死信的 last_error",
                    expected=f"写明异常类型 {name} 和异常信息",
                    actual=repr(last_error),
                )
            )
        logged = caplog.text + "".join(capsys.readouterr())
        if "Traceback" not in logged or name not in logged:
            raise AssertionError(
                explain(
                    f"{scene}，看消费者的日志",
                    expected="有完整的堆栈，能看出错在哪一行，例如 logger.exception",
                    actual="没有任何日志" if not logged.strip() else "有日志，但没有堆栈",
                )
            )


@pytest.mark.skipif(sys.platform == "win32", reason="这个系统上不检查：Windows 没有 SIGTERM 信号")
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
    ) as child:
        wait_line(child, "开始资料 A", doing="启动 serve()，应领取任务并处理第一篇")
        child.send_signal(signal.SIGTERM)
        # 信号处理器设置事件后，才允许模型给出当前篇的结果。
        try:
            wait_line(
                child, "收到退出信号", doing="处理第一篇时收到 SIGTERM，应设置停止事件，不直接退出"
            )
        finally:
            gate.touch()
        wait_exit(child, doing="第一篇返回之后，保存断点并退出")
        started = [line for line in child.stdout.splitlines() if line.startswith("开始资料")]
        check(started, ["开始资料 A"], note="退出时不能再开启第二篇")
    check(
        checkpoint(store, job_id),
        "第 1 篇：摘要 A；第 2 篇：未完成",
        note="正在执行的一篇应已提交",
    )
    worker = cast("Worker", modules[1].Worker(store, summary))
    check(
        await await_within(worker.run_once(asyncio.Event()), seconds=TIME_LIMIT),
        True,
        note="下一位消费者调用 run_once()，应马上领到任务：交回时要释放租约，也不消耗尝试次数",
    )
    check(
        await read_progress(store, "alice", job_id),
        "状态 done，完成 2/2 篇，汇总：摘要 A、摘要 B",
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
    await await_within(worker.run_once(stopping), seconds=TIME_LIMIT)
    check(calls, [], note="查询下一篇期间收到停止信号，不能开启新模型调用")
    check(
        await read_progress(store, "alice", new_job),
        "状态 queued，完成 0/1 篇，没有汇总",
        note="尚未开始当前篇就停止时，交回任务",
    )


@pytest.mark.skipif(
    sys.platform == "win32",
    reason="这个系统上不检查：serve() 用 loop.add_signal_handler 注册 SIGTERM，Windows 不支持",
)
async def test_database_outage(
    store: JobStore, modules: tuple[ModuleType, ModuleType], monkeypatch: pytest.MonkeyPatch
) -> None:
    """数据库暂时连不上时，消费者等一会儿再领取，恢复后继续处理"""
    good_url = store.url
    attempts: list[float] = []
    real_claim = store.claim

    async def counted_claim() -> Job | None:
        if store.url != good_url:
            attempts.append(time.monotonic())
        return await real_claim()

    monkeypatch.setattr(store, "claim", counted_claim)
    calls: list[str] = []

    async def model(document: str) -> str:
        calls.append(document)
        if document == "B" and calls.count("B") == 1:
            store.url = bad_url
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, model))
    stop = asyncio.Event()

    async def until(condition: Callable[[], bool], note: str) -> None:
        deadline = time.monotonic() + 40
        while not condition():
            if serving.done():
                error = serving.exception()
                raise AssertionError(
                    explain(
                        f"{note}，消费者不能退出",
                        expected="serve() 接住连接错误，等一会儿再领取",
                        actual=f"serve() 已经结束，{describe_failure(error)}",
                    )
                )
            if time.monotonic() > deadline:
                raise AssertionError(explain(note, expected="40 秒内做到", actual="一直没有"))
            await asyncio.sleep(0.02)

    def finished(job_id: int) -> bool:
        return query(good_url, "select status from jobs where id = %s", (job_id,)) == ("done",)

    async def hang_up(_reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        writer.close()

    # 冒充正在重启的数据库：接到连接马上挂断，psycopg 报 OperationalError
    async with await asyncio.start_server(hang_up, "127.0.0.1", 0) as restarting:
        port = restarting.sockets[0].getsockname()[1]
        bad_url = make_conninfo(good_url, host="127.0.0.1", port=port)
        first = await enqueue(store, ["A"])
        store.url = bad_url
        serving = asyncio.create_task(worker.serve(stop))
        try:
            await until(lambda: len(attempts) >= 3, "领取时数据库连不上，应当反复再试")
            waited = attempts[2] - attempts[0]
            if waited < 0.05:
                raise AssertionError(
                    explain(
                        "数据库连不上时，两次领取之间要等一会儿，否则会把刚恢复的数据库又压垮",
                        expected="3 次领取至少隔开 0.05 秒",
                        actual=f"3 次领取一共只用了 {waited:.3f} 秒",
                    )
                )
            store.url = good_url
            await until(lambda: finished(first), "数据库恢复后，等着的任务应当被处理")

            second = await enqueue(store, ["B"])
            attempts.clear()
            await until(lambda: len(attempts) >= 2, "模型返回时数据库断了，摘要和失败都写不进去")
            store.url = good_url
            query(good_url, "update jobs set lease_until = now() where id = %s", (second,))
            await until(lambda: finished(second), "租约到期后，任务应当被重新领取并做完")
            check(quota(good_url), "额度还剩 8 份", note="原有 10 份，两篇资料只扣两份")

            # 让抖动总取最大值，等到退避够长了再要求停止，才看得出等待时有没有理会停止信号
            monkeypatch.setattr(random, "uniform", lambda _low, high: high)
            monkeypatch.setattr(random, "random", lambda: 0.999)
            store.url = bad_url
            attempts.clear()
            await until(
                lambda: (
                    len(attempts) >= 8 or len(attempts) >= 2 and attempts[-1] - attempts[-2] >= 1.4
                ),
                "数据库再次断开",
            )
            stop.set()
            await asyncio.wait({serving}, timeout=1.4)
            if not serving.done():
                raise AssertionError(
                    explain(
                        "数据库断了一阵，退避已经超过 1 秒，这时收到停止信号",
                        expected="马上醒来退出，不把这次退避睡完",
                        actual="1.4 秒后还没有退出，检查等待时有没有同时等停止事件",
                    )
                )
        finally:
            stop.set()
            serving.cancel()
            await asyncio.gather(serving, return_exceptions=True)


def describe_failure(error: BaseException | None) -> str:
    """异常类型，加上读者自己的文件里出错的位置。"""
    if error is None:
        return "没有抛出异常"
    own = [
        frame
        for frame in traceback.extract_tb(error.__traceback__)
        if Path(frame.filename).resolve().is_relative_to(target_dir().resolve())
    ]
    where = f"（{Path(own[-1].filename).name} 第 {own[-1].lineno} 行）" if own else ""
    return f"抛出了 {type(error).__name__}{where}"


async def test_cancel(store: JobStore, modules: tuple[ModuleType, ModuleType]) -> None:
    """会话所有者能取消排队中或执行中的任务，正在执行的结果不会再入库"""
    queued = await enqueue(store, ["Q"])
    check(
        await await_within(store.cancel("bob", queued), seconds=TIME_LIMIT),
        False,
        note="别人调用 cancel()，应返回 False",
    )
    check(
        await await_within(store.cancel("alice", queued), seconds=TIME_LIMIT),
        True,
        note="会话所有者取消排队中的任务，cancel() 应返回 True",
    )
    check(
        await await_within(store.claim(), seconds=TIME_LIMIT),
        None,
        note="取消后即使任务已到点也不能领取",
    )
    job_id = await enqueue(store, ["A", "B"])
    job = await claim(store)
    await await_within(store.commit_summary(job, 0, "摘要 A"), seconds=TIME_LIMIT)
    called, resume = asyncio.Event(), asyncio.Event()

    async def delayed(document: str) -> str:
        called.set()
        await resume.wait()
        return await summary(document)

    worker = cast("Worker", modules[1].Worker(store, delayed))
    task = asyncio.create_task(worker.process(job, asyncio.Event()))
    try:
        await await_within(called.wait(), seconds=TIME_LIMIT)
        check(
            await await_within(store.cancel("alice", job_id), seconds=TIME_LIMIT),
            True,
            note="正在生成第二篇时取消任务，cancel() 应返回 True",
        )
    finally:
        resume.set()
        await await_within(task, seconds=TIME_LIMIT)
    check(
        checkpoint(store, job_id),
        "第 1 篇：摘要 A；第 2 篇：未完成",
        note="已提交篇保留，迟到结果不落库",
    )
    check(quota(store.url), "额度还剩 9 份", note="取消不能多扣或退回已提交篇的额度")
    check(
        await read_progress(store, "alice", job_id),
        "状态 cancelled，完成 1/2 篇，没有汇总",
        note="取消后依然可查询已提交篇数",
    )
    check(
        await await_within(store.cancel("alice", job_id), seconds=TIME_LIMIT),
        False,
        note="任务已经取消，再调用 cancel() 应返回 False",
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
        await await_within(entered.wait(), seconds=TIME_LIMIT)
        check(
            await await_within(store.cancel("alice", blocked_id), seconds=TIME_LIMIT),
            True,
            note="模型还没返回时取消任务，cancel() 应返回 True",
        )
        try:
            await asyncio.wait_for(blocked_task, timeout=TIME_LIMIT)
        except TimeoutError:
            raise AssertionError(
                explain(
                    "取消落库后应在续租失败时清理模型",
                    expected="消费函数在模型未返回时结束",
                    actual=f"{TIME_LIMIT} 秒后还在等待模型",
                )
            ) from None
        check(finished.is_set(), True, note="退出处理前应等待模型协程完成取消清理")
        check(
            await read_progress(store, "alice", blocked_id),
            "状态 cancelled，完成 0/1 篇，没有汇总",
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
            await await_within(finished_or_waiting(commit_task, writer_name), seconds=TIME_LIMIT)
            cancel_task = asyncio.create_task(canceller.cancel("alice", job_id))
            tasks.append(cancel_task)
            await await_within(finished_or_waiting(cancel_task, cancel_name), seconds=TIME_LIMIT)
            cancelled_first = cancel_task.done() and cancel_task.result()
        await await_within(asyncio.gather(*tasks), seconds=TIME_LIMIT)
        if cancelled_first:
            check(
                await read_progress(store, "alice", job_id),
                "状态 cancelled，完成 0/1 篇，没有汇总",
                note="取消在提交解除阻塞前已落库，迟到的摘要不能写入",
            )
            check(quota(store.url), before_quota, note="先落库的取消也禁止迟到扣费")
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

"""调研与写作交接的行为判题。"""

import asyncio
from types import ModuleType
from typing import Any

import pytest
from lesson_kit import assert_equal, assert_raises_async, await_within, explain, import_target

WAIT = 1.5


@pytest.fixture(scope="session")
def workflow() -> ModuleType:
    return import_target("workflow")


def test_brief_route(workflow: ModuleType) -> None:
    """速览只查指定主题的手册。"""
    calls: list[tuple[str, str]] = []

    async def research(topic: str, source: str) -> tuple[Any, ...]:
        calls.append((topic, source))
        return (workflow.Evidence(source, "材料甲"),)

    async def write(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
        return evidence

    request = workflow.Request("出差申请", "brief")
    asyncio.run(await_within(workflow.run_workflow(request, research, write), seconds=WAIT))
    assert_equal("速览按主题查一次手册", expected=[("出差申请", "handbook")], actual=calls)


def test_brief_handoff(workflow: ModuleType) -> None:
    """速览把原请求和调研证据交给写作角色，采用它选出的条目。"""
    request = workflow.Request("差旅核销", "brief")
    original = tuple(workflow.Evidence("handbook", text) for text in ("交通票", "住宿票", "审批单"))
    selected = (original[2], original[0])
    calls: list[tuple[Any, tuple[Any, ...]]] = []

    async def research(topic: str, source: str) -> tuple[Any, ...]:
        return original

    async def write(received: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
        calls.append((received, evidence))
        return selected

    result = asyncio.run(
        await_within(workflow.run_workflow(request, research, write), seconds=WAIT)
    )
    assert_equal(
        "写作只调用一次，收到原请求和完整资料", expected=[(request, original)], actual=calls
    )
    assert_equal("尊重写作角色的选择和顺序", expected=selected, actual=result)


def test_concurrent_research(workflow: ModuleType) -> None:
    """对照同时推进手册和问答两项调研。"""

    async def check() -> None:
        started = {source: asyncio.Event() for source in ("handbook", "faq")}
        calls: list[tuple[str, str]] = []

        async def research(topic: str, source: str) -> tuple[Any, ...]:
            calls.append((topic, source))
            started[source].set()
            other = "faq" if source == "handbook" else "handbook"
            await started[other].wait()
            return (workflow.Evidence(source, "证据"),)

        async def write(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
            return evidence

        request = workflow.Request("酒店预订", "compare")
        await await_within(
            workflow.run_workflow(request, research, write),
            seconds=WAIT,
            note="两个来源都要先启动才能越过开始信号，检查是否过早等待了其中一个",
        )
        assert_equal(
            "各查一次原主题",
            expected=[("酒店预订", "faq"), ("酒店预订", "handbook")],
            actual=sorted(calls),
        )

    asyncio.run(check())


def test_compare_handoff(workflow: ModuleType) -> None:
    """对照等两路调研都完成后，按手册再问答的顺序交接。"""

    async def check() -> None:
        faq_finished = asyncio.Event()
        finished: list[str] = []
        calls: list[tuple[Any, tuple[Any, ...], list[str]]] = []
        request = workflow.Request("票据归档", "compare")
        handbook = workflow.Evidence("handbook", "保留原始票据")
        handbook_extra = workflow.Evidence("handbook", "按月份归档")
        faq = workflow.Evidence("faq", "电子票据保留原件")
        faq_extra = workflow.Evidence("faq", "补交时备注原因")
        selected = (handbook_extra, faq_extra, handbook)

        async def research(topic: str, source: str) -> tuple[Any, ...]:
            if source == "faq":
                finished.append(source)
                faq_finished.set()
                return (faq, faq_extra)
            await faq_finished.wait()
            finished.append(source)
            return (handbook, handbook_extra)

        async def write(received: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
            calls.append((received, evidence, finished.copy()))
            return selected

        result = await await_within(
            workflow.run_workflow(request, research, write),
            seconds=WAIT,
            note="问答先完成；手册也完成后才能把两份证据交给写作角色",
        )
        assert_equal(
            "即使问答先完成，写作也应只收到一次完整交接",
            expected=[(request, (handbook, handbook_extra, faq, faq_extra), ["faq", "handbook"])],
            actual=calls,
        )
        assert_equal("按写作选定的顺序交付条目", expected=selected, actual=result)

    asyncio.run(check())


def test_grounded_selection(workflow: ModuleType) -> None:
    """缺少证据或出现空稿、伪造来源与篡改原文时拒绝交付。"""

    async def check() -> None:
        topic = "制度更新"
        handbook = workflow.Evidence("handbook", "二十日内提交")
        faq = workflow.Evidence("faq", "允许补交申请")
        drafts = (
            (),
            (workflow.Evidence("email", "二十日内提交"),),
            (workflow.Evidence("faq", "二十日内提交"),),
            (handbook, workflow.Evidence("handbook", "二十个工作日内提交")),
            (handbook, workflow.Evidence("faq", "工作日内可补交")),
            (workflow.Evidence("handbook", faq.text),),
        )

        async def research(topic: str, source: str) -> tuple[Any, ...]:
            return (handbook,) if source == "handbook" else (faq,)

        def writer_returning(draft: tuple[Any, ...]) -> Any:
            async def write(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
                return draft

            return write

        for mode in ("brief", "compare"):
            request = workflow.Request(topic, mode)
            for draft in drafts:
                await assert_raises_async(
                    ValueError,
                    workflow.run_workflow(request, research, writer_returning(draft)),
                    note=f"{mode} 路线的稿件 {draft!r} 不能交付，检查来源与原文的组合",
                    seconds=WAIT,
                )

        writer_calls = 0

        def incomplete_research(missing: set[str]) -> Any:
            async def research_available(topic: str, source: str) -> tuple[Any, ...]:
                if source in missing:
                    return ()
                return await research(topic, source)

            return research_available

        async def invented_draft(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
            nonlocal writer_calls
            writer_calls += 1
            return (handbook,)

        for mode, missing in (
            ("brief", {"handbook"}),
            ("compare", {"faq"}),
            ("compare", {"handbook"}),
            ("compare", {"handbook", "faq"}),
        ):
            await assert_raises_async(
                ValueError,
                workflow.run_workflow(
                    workflow.Request(topic, mode),
                    incomplete_research(missing),
                    invented_draft,
                ),
                note=f"{mode} 路线缺少 {sorted(missing)} 的证据，应报告缺失",
                seconds=WAIT,
            )
        assert_equal("缺少证据时不要调用写作角色", expected=0, actual=writer_calls)

    asyncio.run(check())


async def run_with_cleanup(task: asyncio.Task[Any]) -> None:
    if not task.done():
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)


def test_research_failure(workflow: ModuleType) -> None:
    """调研失败时取消另一项调研，等清理完成后报告原因，跳过写作。"""

    async def check(failed_source: str) -> None:
        sibling_started = asyncio.Event()
        sibling_finished = asyncio.Event()
        blocker = asyncio.Event()
        failure = OSError(f"{failed_source} 暂时不可读取")
        writes = 0

        async def research(topic: str, source: str) -> tuple[Any, ...]:
            if source == failed_source:
                await sibling_started.wait()
                raise failure
            try:
                sibling_started.set()
                await blocker.wait()
                return (workflow.Evidence(source, "证据"),)
            finally:
                await asyncio.sleep(0)
                sibling_finished.set()

        async def write(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
            nonlocal writes
            writes += 1
            return evidence

        def contains_failure(error: BaseException) -> bool:
            if error is failure:
                return True
            if isinstance(error, BaseExceptionGroup):
                return any(contains_failure(item) for item in error.exceptions)
            return error.__cause__ is not None and contains_failure(error.__cause__)

        request = workflow.Request("差旅报销", "compare")
        try:
            error = await assert_raises_async(
                Exception,
                workflow.run_workflow(request, research, write),
                note="调研失败后应该把错误交给调用方",
                seconds=WAIT,
            )
            if not contains_failure(error):
                pytest.fail(explain("没有保留抛出的调研错误", expected=failure, actual=error))
            assert_equal(
                "错误离开工作流之前，另一项调研已经清理",
                expected=True,
                actual=sibling_finished.is_set(),
            )
            assert_equal("调研失败后跳过写作", expected=0, actual=writes)
        finally:
            blocker.set()

    for failed_source in ("handbook", "faq"):
        asyncio.run(check(failed_source))


def test_cancel_research(workflow: ModuleType) -> None:
    """取消调研中的工作流会清理两项调研并继续向外传播取消。"""

    async def check(mode: str) -> None:
        sources = ("handbook",) if mode == "brief" else ("handbook", "faq")
        started = {source: asyncio.Event() for source in sources}
        cleaned: set[str] = set()
        blocker = asyncio.Event()
        writes = 0

        async def research(topic: str, source: str) -> tuple[Any, ...]:
            try:
                started[source].set()
                await blocker.wait()
                return (workflow.Evidence(source, "证据"),)
            finally:
                await asyncio.sleep(0)
                cleaned.add(source)

        async def write(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
            nonlocal writes
            writes += 1
            return evidence

        request = workflow.Request("申请变更", mode)
        task = asyncio.create_task(workflow.run_workflow(request, research, write))
        try:
            for source in started:
                await await_within(
                    started[source].wait(), seconds=WAIT, note=f"{mode} 取消前应启动 {source} 调研"
                )
            task.cancel()
            await assert_raises_async(
                asyncio.CancelledError, task, note=f"{mode} 调用方应收到取消", seconds=WAIT
            )
            assert_equal(
                f"{mode} 调用方收到取消前，已启动的调研应完成清理",
                expected=set(sources),
                actual=cleaned,
            )
            assert_equal("取消后跳过写作", expected=0, actual=writes)
        finally:
            blocker.set()
            await run_with_cleanup(task)

    for mode in ("brief", "compare"):
        asyncio.run(check(mode))


def test_cancel_writing(workflow: ModuleType) -> None:
    """取消写作中的工作流会清理写作任务并继续向外传播取消。"""

    async def check(mode: str) -> None:
        writing_real_evidence = asyncio.Event()
        cleaned = asyncio.Event()
        blocker = asyncio.Event()
        available = (
            workflow.Evidence("handbook", "先查申请单"),
            workflow.Evidence("faq", "找不到时联系行政"),
        )
        expected = available[:1] if mode == "brief" else available

        async def research(topic: str, source: str) -> tuple[Any, ...]:
            return (available[0],) if source == "handbook" else (available[1],)

        async def write(request: Any, evidence: tuple[Any, ...]) -> tuple[Any, ...]:
            if evidence != expected:
                return evidence
            try:
                writing_real_evidence.set()
                await blocker.wait()
                return evidence
            finally:
                await asyncio.sleep(0)
                cleaned.set()

        request = workflow.Request("行程审批", mode)
        task = asyncio.create_task(workflow.run_workflow(request, research, write))
        try:
            await await_within(
                writing_real_evidence.wait(), seconds=WAIT, note=f"{mode} 要先交接本路线的完整资料"
            )
            task.cancel()
            await assert_raises_async(
                asyncio.CancelledError,
                task,
                note=f"{mode} 写作中的取消应继续向外传播",
                seconds=WAIT,
            )
            assert_equal(f"{mode} 收到取消前写作已清理", expected=True, actual=cleaned.is_set())
        finally:
            blocker.set()
            await run_with_cleanup(task)

    for mode in ("brief", "compare"):
        asyncio.run(check(mode))

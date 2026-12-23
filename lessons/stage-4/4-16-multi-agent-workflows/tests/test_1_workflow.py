"""调研与写作交接的行为判题。"""

import asyncio
from types import ModuleType
from typing import Any

from helpers import WAIT, cancel_and_collect, error_of
from lesson_kit import assert_equal, assert_raises_async, await_within

type Items = tuple[Any, ...]


async def keep_all(request: Any, evidence: Items) -> Items:
    return evidence


def test_brief(workflow: ModuleType) -> None:
    """速览只查一次手册再交给写作，没见过的路线直接报错，不去查资料。"""
    request = workflow.Request("差旅核销", "brief")
    found = tuple(workflow.Evidence("handbook", text) for text in ("交通票", "住宿票", "审批单"))
    selected = (found[2], found[0])
    lookups: list[tuple[str, str]] = []
    drafts: list[tuple[Any, Items]] = []

    async def research(topic: str, source: str) -> Items:
        lookups.append((topic, source))
        return found

    async def write(received: Any, evidence: Items) -> Items:
        drafts.append((received, evidence))
        return selected

    report = asyncio.run(
        await_within(workflow.run_workflow(request, research, write), seconds=WAIT)
    )
    assert_equal("速览按主题查一次手册", expected=[("差旅核销", "handbook")], actual=lookups)
    assert_equal("写作只调用一次，收到原请求和完整资料", expected=[(request, found)], actual=drafts)
    assert_equal("交付写作角色选的条目，次序不变", expected=selected, actual=report.items)

    unknown: list[str] = []

    async def look(topic: str, source: str) -> Items:
        unknown.append(source)
        return (workflow.Evidence(source, "材料"),)

    async def check() -> None:
        for mode in ("deep", "", "Brief"):
            request = workflow.Request("差旅报销", mode)
            await error_of(
                workflow.run_workflow(request, look, keep_all),
                Exception,
                note=f"mode 是 {mode!r}，不是 brief 也不是 compare",
            )
            assert_equal(f"mode 是 {mode!r} 时不该开始调研", expected=[], actual=unknown)

    asyncio.run(check())


def test_compare(workflow: ModuleType) -> None:
    """对照同时查手册和问答，都查完之后按手册在前、问答在后交接。"""

    async def check() -> None:
        started = {source: asyncio.Event() for source in ("handbook", "faq")}
        faq_done = asyncio.Event()
        lookups: list[tuple[str, str]] = []
        drafts: list[Items] = []
        found = {
            source: tuple(workflow.Evidence(source, f"{source} 第 {n} 条") for n in (1, 2))
            for source in started
        }

        async def research(topic: str, source: str) -> Items:
            lookups.append((topic, source))
            started[source].set()
            await started["faq" if source == "handbook" else "handbook"].wait()
            if source == "handbook":
                await faq_done.wait()
                await asyncio.sleep(0.01)
            else:
                faq_done.set()
            return found[source]

        async def write(request: Any, evidence: Items) -> Items:
            drafts.append(evidence)
            return evidence

        report = await await_within(
            workflow.run_workflow(workflow.Request("酒店预订", "compare"), research, write),
            seconds=WAIT,
            note="两路都开始之后才会有结果，检查是不是等完一路才开始另一路",
        )
        expected = [("酒店预订", "faq"), ("酒店预订", "handbook")]
        assert_equal("两路各查一次原主题", expected=expected, actual=sorted(lookups))
        both = found["handbook"] + found["faq"]
        assert_equal("问答先查完，交接时仍排在手册后面", expected=[both], actual=drafts)
        assert_equal("交付全部条目", expected=both, actual=report.items)

    asyncio.run(check())


def test_retry(workflow: ModuleType) -> None:
    """只读的调研断线或超时就再试，不超过规定的次数；写作超时不重试。"""

    async def check() -> None:
        calls: list[str] = []
        trouble: list[object] = []

        async def research(topic: str, source: str) -> Items:
            calls.append(source)
            problem = trouble.pop(0) if source == "faq" and trouble else None
            if isinstance(problem, Exception):
                raise problem
            if problem == "hang":
                await asyncio.sleep(3600)
            return (workflow.Evidence(source, "证据"),)

        async def run(limits: Any, write: Any = keep_all) -> Any:
            calls.clear()
            request = workflow.Request("差旅报销", "compare")
            return await workflow.run_workflow(request, research, write, limits)

        quick = workflow.Limits(research_seconds=0.05)
        for title, problem in (("断线", ConnectionResetError("断了")), ("一直不回应", "hang")):
            trouble[:] = [problem]
            await await_within(run(quick), seconds=WAIT, note=f"问答库第一次{title}，第二次正常")
            expected = ["faq", "faq", "handbook"]
            assert_equal(f"问答库{title}一次后再查", expected=expected, actual=sorted(calls))

        for attempts in (2, 3):
            trouble[:] = [ConnectionResetError("断了")] * 5
            limits = workflow.Limits(research_attempts=attempts)
            await error_of(run(limits), OSError, note="问答库一直断线，试完就该把错误交出来")
            count = calls.count("faq")
            assert_equal("research_attempts 包括第一次", expected=attempts, actual=count)

        trouble[:] = [KeyError("写错的字段名")] * 5
        await error_of(run(quick), KeyError, note="程序写错引起的异常要照常抛出")
        assert_equal("程序写错了，再试也一样", expected=1, actual=calls.count("faq"))

        trouble.clear()
        writes = 0

        async def stuck(request: Any, evidence: Items) -> Items:
            nonlocal writes
            writes += 1
            await asyncio.sleep(3600)
            return evidence

        limits = workflow.Limits(write_seconds=0.05)
        await error_of(run(limits, stuck), TimeoutError, note="写作超过 write_seconds 就停下")
        assert_equal("写作超时之后不自动再写一遍", expected=1, actual=writes)

    asyncio.run(check())


def test_interrupted(workflow: ModuleType) -> None:
    """一路失败或用户取消时，先清理正在做的事再报告，后面的步骤不做。"""

    async def check(failed_source: str) -> None:
        sibling_started, sibling_cleaned = asyncio.Event(), asyncio.Event()
        failure = OSError(f"{failed_source} 暂时不可读取")
        writes = 0

        async def research(topic: str, source: str) -> Items:
            if source == failed_source:
                await sibling_started.wait()
                raise failure
            try:
                sibling_started.set()
                await asyncio.sleep(3600)
                return (workflow.Evidence(source, "证据"),)
            finally:
                await asyncio.sleep(0)
                sibling_cleaned.set()

        async def write(request: Any, evidence: Items) -> Items:
            nonlocal writes
            writes += 1
            return evidence

        request = workflow.Request("差旅报销", "compare")
        note = f"{failed_source} 失败后，不等另一路查完就报告"
        await error_of(workflow.run_workflow(request, research, write), failure, note=note)
        assert_equal("报告之前另一路已经清理", expected=True, actual=sibling_cleaned.is_set())
        assert_equal("调研失败后跳过写作", expected=0, actual=writes)

    for failed_source in ("handbook", "faq"):
        asyncio.run(check(failed_source))

    async def cancel(stage: str) -> None:
        busy = {"handbook", "faq"} if stage == "调研" else {"write"}
        started = {name: asyncio.Event() for name in busy}
        cleaned: set[str] = set()

        async def work(name: str, result: Items) -> Items:
            if name not in busy:
                return result
            try:
                started[name].set()
                await asyncio.sleep(3600)
                return result
            finally:
                await asyncio.sleep(0)
                cleaned.add(name)

        async def research(topic: str, source: str) -> Items:
            return await work(source, (workflow.Evidence(source, "证据"),))

        async def write(request: Any, evidence: Items) -> Items:
            return await work("write", evidence)

        # 允许带缺口也一样：取消不是「这一路没查到」
        request = workflow.Request("申请变更", "compare", allow_gaps=True)
        task = asyncio.create_task(workflow.run_workflow(request, research, write))
        try:
            for name, event in started.items():
                await await_within(event.wait(), seconds=WAIT, note=f"等 {name} 开始")
            task.cancel()
            await assert_raises_async(
                asyncio.CancelledError, task, note=f"{stage}时取消，调用方应收到取消", seconds=WAIT
            )
            assert_equal(f"{stage}时取消，收到取消前已清理", expected=busy, actual=cleaned)
        finally:
            await cancel_and_collect(task)

    for stage in ("调研", "写作"):
        asyncio.run(cancel(stage))


def test_gaps(workflow: ModuleType) -> None:
    """允许带缺口时，一路查不到仍然交付，并写明缺了哪一路；两路都没有就报错。"""

    async def check() -> None:
        faq_tried = asyncio.Event()
        broken: dict[str, object] = {}
        drafts: list[Items] = []

        async def research(topic: str, source: str) -> Items:
            problem = broken.get(source)
            if source == "faq":
                faq_tried.set()
            elif not isinstance(problem, Exception):
                await faq_tried.wait()
                await asyncio.sleep(0.02)
            if isinstance(problem, Exception):
                raise problem
            return () if problem == "empty" else (workflow.Evidence(source, "证据"),)

        async def write(request: Any, evidence: Items) -> Items:
            drafts.append(evidence)
            return evidence

        def run() -> Any:
            faq_tried.clear()
            drafts.clear()
            request = workflow.Request("差旅报销", "compare", allow_gaps=True)
            return workflow.run_workflow(request, research, write)

        only_handbook = (workflow.Evidence("handbook", "证据"),)
        for title, problem in (("断线", ConnectionError("断线")), ("没有这个主题", "empty")):
            broken = {"faq": problem}
            report = await await_within(run(), seconds=WAIT, note=f"问答库{title}，手册正常")
            assert_equal(f"问答库{title}时，写作收到手册", expected=[only_handbook], actual=drafts)
            actual = (report.items, tuple(report.missing))
            assert_equal(
                f"问答库{title}时的交付", expected=(only_handbook, ("faq",)), actual=actual
            )

        broken = {}
        report = await await_within(run(), seconds=WAIT)
        assert_equal("两路都查到时没有缺口", expected=(), actual=tuple(report.missing))

        broken = {"handbook": ConnectionError("断线"), "faq": "empty"}
        await error_of(run(), Exception, note="两路都没有查到，没有东西可以交付")
        assert_equal("没有证据就不写稿", expected=[], actual=drafts)

        broken = {"faq": KeyError("写错的字段名")}
        await error_of(run(), KeyError, note="程序写错了不算缺口，要照常抛出")

    asyncio.run(check())


def test_draft(workflow: ModuleType) -> None:
    """稿件的每条都要来自这次的证据，每个来源都要用到，漏了就指出是哪一路，重复的只留一条。"""

    async def check() -> None:
        handbook = workflow.Evidence("handbook", "二十日内提交")
        faq = workflow.Evidence("faq", "允许补交申请")
        writes = 0

        async def research(topic: str, source: str) -> Items:
            return (handbook,) if source == "handbook" else (faq,)

        def writer(draft: Items) -> Any:
            async def write(request: Any, evidence: Items) -> Items:
                return draft

            return write

        drafts: tuple[Items, ...] = (
            (),
            (handbook, faq, workflow.Evidence("email", "二十日内提交")),
            (handbook, faq, workflow.Evidence("faq", "二十日内提交")),
            (faq, workflow.Evidence("handbook", "二十个工作日内提交"), handbook),
        )
        for mode in ("brief", "compare"):
            request = workflow.Request("制度更新", mode)
            for draft in drafts:
                note = f"{mode} 路线的稿件 {draft!r} 不能交付"
                run = workflow.run_workflow(request, research, writer(draft))
                await error_of(run, ValueError, note=note)

        async def invent(request: Any, evidence: Items) -> Items:
            nonlocal writes
            writes += 1
            return (handbook,)

        for mode, missing in (("brief", "handbook"), ("compare", "faq"), ("compare", "handbook")):

            async def partial(topic: str, source: str, missing: str = missing) -> Items:
                return () if source == missing else await research(topic, source)

            run = workflow.run_workflow(workflow.Request("制度更新", mode), partial, invent)
            await error_of(run, ValueError, note=f"{mode} 路线没有查到 {missing}，应报告缺失")
        assert_equal("缺少证据时不要调用写作角色", expected=0, actual=writes)

    asyncio.run(check())

    async def coverage() -> None:
        found = {
            source: tuple(workflow.Evidence(source, f"{source} 第 {n} 条") for n in (1, 2))
            for source in ("handbook", "faq")
        }

        async def research(topic: str, source: str) -> Items:
            return found[source]

        async def deliver(draft: Items, mode: str = "compare") -> Any:
            async def write(request: Any, evidence: Items) -> Items:
                return draft

            return await workflow.run_workflow(workflow.Request("报销", mode), research, write)

        for kept, left_out in (("handbook", "faq"), ("faq", "handbook")):
            note = f"稿件只有 {kept} 的条目，漏掉了 {left_out}"
            error = await error_of(deliver(found[kept]), ValueError, note=note)
            missing = tuple(getattr(error, "missing", ()))
            assert_equal(f"{note}，异常的 missing 要写明", expected=(left_out,), actual=missing)

        first, second = found["handbook"][1], found["faq"][0]
        draft = (first, second, first, second, second)
        report = await await_within(deliver(draft), seconds=WAIT)
        assert_equal("重复的只留第一次", expected=(first, second), actual=tuple(report.items))
        report = await await_within(deliver((first, first), "brief"), seconds=WAIT)
        assert_equal("速览也去掉重复", expected=(first,), actual=tuple(report.items))

    asyncio.run(coverage())

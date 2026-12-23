"""串起调研与写作的工作流。"""

# region contracts
import asyncio
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Literal

type Source = Literal["handbook", "faq"]
type Mode = Literal["brief", "compare"]


@dataclass(frozen=True)
class Request:
    topic: str
    mode: Mode
    allow_gaps: bool = False  # 有一路查不到时，要不要带着缺口交付


@dataclass(frozen=True)
class Evidence:
    source: Source
    text: str


@dataclass(frozen=True)
class Limits:
    research_seconds: float = 10
    research_attempts: int = 2  # 包括第一次
    write_seconds: float = 30


type EvidenceSet = tuple[Evidence, ...]
type Researcher = Callable[[str, Source], Coroutine[None, None, EvidenceSet]]
type Writer = Callable[[Request, EvidenceSet], Coroutine[None, None, EvidenceSet]]


# endregion contracts


# region outcome
@dataclass(frozen=True)
class Report:
    items: EvidenceSet
    missing: tuple[Source, ...] = ()  # 没有查到的来源，要显示给用户


class Rejected(ValueError):
    """资料或稿件不合格，不能交付。missing 是缺了哪几路。"""

    def __init__(self, message: str, missing: tuple[Source, ...] = ()) -> None:
        super().__init__(message)
        self.missing = missing


# endregion outcome


# region look-up
async def look_up(topic: str, source: Source, research: Researcher, limits: Limits) -> EvidenceSet:
    """查一路资料。只读，超时或断线就再试。"""
    attempt = 1
    while True:
        try:
            async with asyncio.timeout(limits.research_seconds):
                return await research(topic, source)
        except OSError:  # TimeoutError、ConnectionError 都是它的子类
            if attempt >= limits.research_attempts:
                raise
            attempt += 1


# endregion look-up


# region collect
async def collect_evidence(
    request: Request, research: Researcher, limits: Limits
) -> tuple[EvidenceSet, tuple[Source, ...]]:
    routes: dict[str, tuple[Source, ...]] = {
        "brief": ("handbook",),
        "compare": ("handbook", "faq"),
    }
    sources = routes[request.mode]
    tasks = [
        asyncio.create_task(look_up(request.topic, source, research, limits)) for source in sources
    ]
    try:
        results = await asyncio.gather(*tasks, return_exceptions=request.allow_gaps)
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    evidence: list[Evidence] = []
    missing: list[Source] = []
    for source, result in zip(sources, results, strict=True):
        if isinstance(result, BaseException) and not isinstance(result, OSError):
            raise result
        if isinstance(result, BaseException) or not result:
            missing.append(source)
        else:
            evidence += result
    if not evidence or (missing and not request.allow_gaps):
        raise Rejected("没有查到资料", tuple(missing))
    return tuple(evidence), tuple(missing)


# endregion collect


# region check-draft
def check_draft(draft: EvidenceSet, evidence: EvidenceSet) -> EvidenceSet:
    items: list[Evidence] = []
    for item in draft:
        if item not in evidence:
            raise Rejected("稿件里有编出来的条目")
        if item not in items:
            items.append(item)
    if not items:
        raise Rejected("稿件是空的")
    left_out = {item.source for item in evidence} - {item.source for item in items}
    if left_out:
        raise Rejected("稿件漏掉了一路", tuple(sorted(left_out)))
    return tuple(items)


# endregion check-draft


# region run-workflow
async def run_workflow(
    request: Request, research: Researcher, write: Writer, limits: Limits | None = None
) -> Report:
    limits = limits or Limits()
    evidence, missing = await collect_evidence(request, research, limits)
    async with asyncio.timeout(limits.write_seconds):
        draft = await write(request, evidence)
    return Report(check_draft(draft, evidence), missing)


# endregion run-workflow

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
    """返回查到的证据，和没有查到的来源。"""
    sources: tuple[Source, ...]
    match request.mode:
        case "brief":
            sources = ("handbook",)
        case "compare":
            sources = ("handbook", "faq")
        case _:
            raise ValueError(f"没有这条路线：{request.mode}")

    async def one(source: Source) -> EvidenceSet:
        try:
            return await look_up(request.topic, source, research, limits)
        except OSError:
            if request.allow_gaps:
                return ()
            raise

    async with asyncio.TaskGroup() as group:
        tasks = {source: group.create_task(one(source)) for source in sources}

    found = {source: task.result() for source, task in tasks.items()}
    missing = tuple(source for source in sources if not found[source])
    evidence = tuple(item for source in sources for item in found[source])
    if not evidence or (missing and not request.allow_gaps):
        raise Rejected(f"没有查到：{'、'.join(missing)}", missing)
    return evidence, missing


# endregion collect


# region check-draft
def check_draft(draft: EvidenceSet, evidence: EvidenceSet) -> EvidenceSet:
    """核对稿件，返回去掉重复之后的条目。"""
    items = tuple(dict.fromkeys(draft))  # 字典的键不重复，并且保持加入的次序
    if not items:
        raise Rejected("稿件是空的")
    if any(item not in evidence for item in items):
        raise Rejected("稿件里有本次调研中没有的原文或来源")

    covered = {item.source for item in items}
    missing = tuple(dict.fromkeys(e.source for e in evidence if e.source not in covered))
    if missing:
        raise Rejected(f"稿件漏掉了：{'、'.join(missing)}", missing)
    return items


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

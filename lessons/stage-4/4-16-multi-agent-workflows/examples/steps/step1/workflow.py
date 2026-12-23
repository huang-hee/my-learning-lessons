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
    return ()  # TODO 第 2 步


# endregion look-up


# region collect
async def collect_evidence(
    request: Request, research: Researcher, limits: Limits
) -> tuple[EvidenceSet, tuple[Source, ...]]:
    """返回查到的证据，和没有查到的来源。"""
    match request.mode:
        case "brief":
            return await research(request.topic, "handbook"), ()
        case "compare":
            raise NotImplementedError("对照路线在第 2 步")
        case _:
            raise ValueError(f"没有这条路线：{request.mode}")


# endregion collect


# region check-draft
def check_draft(draft: EvidenceSet, evidence: EvidenceSet) -> EvidenceSet:
    """核对稿件，返回去掉重复之后的条目。"""
    return ()  # TODO 第 2 步


# endregion check-draft


# region run-workflow
async def run_workflow(
    request: Request, research: Researcher, write: Writer, limits: Limits | None = None
) -> Report:
    limits = limits or Limits()
    evidence, missing = await collect_evidence(request, research, limits)
    draft = await write(request, evidence)
    return Report(draft, missing)


# endregion run-workflow

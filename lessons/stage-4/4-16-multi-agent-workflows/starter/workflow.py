"""串起调研与写作的工作流。"""

# region contracts
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Literal

type Source = Literal["handbook", "faq"]
type Mode = Literal["brief", "compare"]


@dataclass(frozen=True)
class Request:
    topic: str
    mode: Mode


@dataclass(frozen=True)
class Evidence:
    source: Source
    text: str


type EvidenceSet = tuple[Evidence, ...]
type Researcher = Callable[[str, Source], Coroutine[None, None, EvidenceSet]]
type Writer = Callable[[Request, EvidenceSet], Coroutine[None, None, EvidenceSet]]
# endregion contracts


async def collect_evidence(request: Request, research: Researcher) -> EvidenceSet:
    # TODO：按请求类型选择资料源。
    return ()


async def run_workflow(request: Request, research: Researcher, write: Writer) -> EvidenceSet:
    # TODO：完成调研后，把资料交给写作角色。
    return ()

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


@dataclass(frozen=True)
class Evidence:
    source: Source
    text: str


type EvidenceSet = tuple[Evidence, ...]
type Researcher = Callable[[str, Source], Coroutine[None, None, EvidenceSet]]
type Writer = Callable[[Request, EvidenceSet], Coroutine[None, None, EvidenceSet]]
# endregion contracts


# region parallel
async def collect_evidence(request: Request, research: Researcher) -> EvidenceSet:
    if request.mode == "brief":
        return await research(request.topic, "handbook")

    handbook, faq = await asyncio.gather(
        research(request.topic, "handbook"),
        research(request.topic, "faq"),
    )
    return handbook + faq


# endregion parallel


async def run_workflow(request: Request, research: Researcher, write: Writer) -> EvidenceSet:
    evidence = await collect_evidence(request, research)
    return await write(request, evidence)

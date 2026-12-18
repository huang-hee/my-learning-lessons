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


# region fail-together
async def collect_evidence(request: Request, research: Researcher) -> EvidenceSet:
    if request.mode == "brief":
        return await research(request.topic, "handbook")

    async with asyncio.TaskGroup() as group:
        handbook = group.create_task(research(request.topic, "handbook"))
        faq = group.create_task(research(request.topic, "faq"))
    handbook_evidence = handbook.result()
    faq_evidence = faq.result()
    if not handbook_evidence or not faq_evidence:
        raise ValueError("对照需要手册和问答两路证据")
    return handbook_evidence + faq_evidence


# endregion fail-together


# region grounded-handoff
async def run_workflow(request: Request, research: Researcher, write: Writer) -> EvidenceSet:
    evidence = await collect_evidence(request, research)
    if not evidence:
        raise ValueError("没有调研证据")

    selected = await write(request, evidence)
    if not selected or any(item not in evidence for item in selected):
        raise ValueError("写作结果必须使用本次调研中的原文和来源")
    return selected


# endregion grounded-handoff

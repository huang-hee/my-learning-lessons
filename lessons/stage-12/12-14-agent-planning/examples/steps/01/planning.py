from dataclasses import dataclass
from threading import Lock
from typing import Literal, TypedDict


class Citation(TypedDict):
    sourceId: str
    version: int
    chunkId: str
    start: int
    end: int
    quote: str
    title: str


class Answer(TypedDict):
    status: Literal["answered", "refused"]
    answer: str | None
    reason: Literal["no_evidence", "ambiguous"] | None
    citations: list[Citation]


class NoteFields(TypedDict):
    title: str
    content: str


class Plan(TypedDict):
    tool: Literal["save_note"]
    arguments: NoteFields


# region 生成计划
def build_plan(answer: Answer, title: str) -> Plan | None:
    content = answer["answer"]
    if answer["status"] != "answered" or not answer["citations"] or not content:
        return None
    return {
        "tool": "save_note",
        "arguments": {"title": title, "content": content},
    }


# endregion 生成计划


# region 参数快照
@dataclass(frozen=True)
class NoteArguments:
    title: str
    content: str


# endregion 参数快照


# region 校验计划
def validate_plan(plan: object) -> NoteArguments:
    raise NotImplementedError


# endregion 校验计划


type Status = Literal["waiting_approval", "saved", "rejected", "cancelled"]
type Decision = Literal["approve", "reject"]


@dataclass(frozen=True)
class Approval:
    call_id: str
    arguments: NoteArguments
    status: Status


class ApprovalBook:
    def __init__(self) -> None:
        self._approvals: dict[str, Approval] = {}
        self._notes: list[NoteArguments] = []
        self._lock = Lock()

    def saved_notes(self) -> tuple[NoteArguments, ...]:
        with self._lock:
            return tuple(self._notes)

    # region 提交审批
    def submit(self, plan: object) -> Approval:
        raise NotImplementedError

    # endregion 提交审批

    # region 决定审批
    def decide(self, call_id: str, decision: Decision, shown: NoteArguments) -> Approval:
        raise NotImplementedError

    # endregion 决定审批

    # region 取消调用
    def cancel(self, call_id: str) -> Approval:
        raise NotImplementedError

    # endregion 取消调用

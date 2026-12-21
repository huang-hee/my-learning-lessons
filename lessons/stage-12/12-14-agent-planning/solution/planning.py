from dataclasses import dataclass, replace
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
    if not isinstance(plan, dict) or set(plan) != {"tool", "arguments"}:
        raise ValueError("计划必须包含工具名和参数")
    if plan["tool"] != "save_note":
        raise ValueError("只支持 save_note")
    arguments = plan["arguments"]
    if not isinstance(arguments, dict) or set(arguments) != {"title", "content"}:
        raise ValueError("笔记只接受 title 和 content")
    title = arguments["title"]
    content = arguments["content"]
    if not isinstance(title, str) or not 1 <= len(title) <= 100:
        raise ValueError("标题必须是 1 到 100 个字符")
    if not isinstance(content, str) or not 1 <= len(content) <= 2000:
        raise ValueError("正文必须是 1 到 2000 个字符")
    return NoteArguments(title=title, content=content)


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
        arguments = validate_plan(plan)
        with self._lock:
            call_id = f"call_{len(self._approvals) + 1}"
            approval = Approval(call_id, arguments, "waiting_approval")
            self._approvals[call_id] = approval
            return approval

    # endregion 提交审批

    # region 决定审批
    def decide(self, call_id: str, decision: Decision, shown: NoteArguments) -> Approval:
        if decision not in ("approve", "reject"):
            raise ValueError("审批决定无效")
        status: Status = "saved" if decision == "approve" else "rejected"
        with self._lock:
            current = self._approvals[call_id]
            if current.arguments != shown:
                raise ValueError("审批所见参数与当前调用不一致")
            if current.status == status:
                return current
            if current.status != "waiting_approval":
                raise ValueError("调用已经结束，无法变更决定")

            result = replace(current, status=status)
            if decision == "approve":
                self._notes.append(current.arguments)
            self._approvals[call_id] = result
            return result

    # endregion 决定审批

    # region 取消调用
    def cancel(self, call_id: str) -> Approval:
        with self._lock:
            current = self._approvals[call_id]
            if current.status != "waiting_approval":
                return current
            result = replace(current, status="cancelled")
            self._approvals[call_id] = result
            return result

    # endregion 取消调用

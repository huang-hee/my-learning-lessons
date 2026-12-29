"""运行事件：信封，和每种事件的载荷。"""

from typing import Annotated, Literal, Self

from pydantic import AfterValidator, Field, StringConstraints, model_validator

from studio_contracts.base import (
    PATTERNS,
    AssetName,
    BlobRef,
    CallId,
    Count,
    ExecutorId,
    FreeObject,
    FreeValue,
    Hash,
    IdempotencyKey,
    Message,
    MessageId,
    NodeId,
    NodePath,
    NodeType,
    NonEmpty,
    ObjectDescriptor,
    Omissible,
    One,
    PortName,
    RunId,
    Scope,
    TaskId,
    TaskKind,
    TimerId,
    Timestamp,
    Traceparent,
    Version,
    Yes,
    unique,
)

RunKind = Literal["workflow", "agent"]
CancelReason = Literal["run_cancelled", "run_failed", "iteration_stopped"]


def _exactly_one(message: Message, name: str) -> None:
    if len(message.model_fields_set & {name, f"{name}_ref"}) != 1:
        raise ValueError(f"{name} 和 {name}_ref 要恰好写一个")


# region 工作流运行的事件


class RunDefinition(Message):
    name: AssetName
    version: Omissible[Version] = None
    hash: Hash


class RunAgent(Message):
    """version 只有发布时评测跑的候选不写，它还不是版本。"""

    name: AssetName
    version: Omissible[Version] = None
    hash: Hash


class LockedAsset(Message):
    """这次运行用到的一份资产的确切版本。"""

    kind: Literal["workflow", "agent", "rule", "skill", "plugin"]
    name: NonEmpty
    # 插件是三段的版本号，其余是整数
    version: Version | Annotated[str, StringConstraints(pattern=PATTERNS["SemVer"])]
    hash: Hash

    @model_validator(mode="after")
    def _check_version(self) -> Self:
        if (self.kind == "plugin") != isinstance(self.version, str):
            raise ValueError("插件的 version 是三段的版本号，其余是整数")
        return self


class ParentRun(Message):
    run_id: RunId
    # 上级是智能体运行时没有
    node: Omissible[NodePath] = None


class Ancestor(Message):
    kind: RunKind
    name: AssetName


class DerivedFrom(Message):
    """局部运行沿用哪次运行的哪些节点。"""

    run_id: RunId
    pinned: Annotated[list[NodePath], AfterValidator(unique)]


class RunStarted(Message):
    """kind 是 workflow 时有 definition 和 inputs（或 inputs_ref），是 agent 时有 agent。"""

    kind: RunKind
    event_schema: One
    plan_hash: Omissible[Hash] = None
    definition: Omissible[RunDefinition] = None
    agent: Omissible[RunAgent] = None
    locked: list[LockedAsset]
    # 引擎受理的运行一定有
    workspace_id: Omissible[NonEmpty] = None
    traceparent: Omissible[Traceparent] = None
    inputs: Omissible[FreeObject] = None
    inputs_ref: Omissible[BlobRef] = None
    parent: Omissible[ParentRun] = None
    # 最外层的运行是 0
    depth: Count
    ancestry: Omissible[list[Ancestor]] = None
    derived_from: Omissible[DerivedFrom] = None

    @model_validator(mode="after")
    def _check_kind(self) -> Self:
        if self.kind == "agent":
            if self.agent is None:
                raise ValueError("缺少 agent")
            return self
        if self.definition is None:
            raise ValueError("缺少 definition")
        _exactly_one(self, "inputs")
        return self


class NodeScheduled(Message):
    node: NodePath
    attempt: Version
    node_type: NodeType
    # 要交给执行器的节点才有
    kind: Omissible[TaskKind] = None
    idempotency_key: IdempotencyKey
    # 只有 core/foreach 有
    item_count: Omissible[Count] = None


class NodeStarted(Message):
    node: NodePath
    attempt: Version
    generation: Version
    executor: ExecutorId
    task_id: TaskId


class NodeCompleted(Message):
    node: NodePath
    attempt: Version
    port: PortName
    output: Omissible[FreeObject] = None
    output_ref: Omissible[BlobRef] = None
    pinned: Omissible[Yes] = None

    @model_validator(mode="after")
    def _check_output(self) -> Self:
        _exactly_one(self, "output")
        return self


class NodeError(Message):
    code: NonEmpty
    message: str
    retryable: bool


class NodeFailed(Message):
    node: NodePath
    attempt: Version
    error: NodeError
    will_retry: bool
    # will_retry 为真时一定有
    retry_at: Omissible[Timestamp] = None
    # 从 error 出口走
    port: Omissible[Literal["error"]] = None

    @model_validator(mode="after")
    def _check_retry(self) -> Self:
        if self.will_retry != (self.retry_at is not None):
            raise ValueError("will_retry 为真时要有 retry_at，为假时不能有")
        if self.will_retry and self.port is not None:
            raise ValueError("will_retry 为真时不能有 port")
        return self


class NodeSkipped(Message):
    node: NodePath
    reason: Literal["no_inbound_taken"]


class NodeCancelled(Message):
    node: NodePath
    attempt: Version
    reason: CancelReason


class NodeLeaseExpired(Message):
    node: NodePath
    attempt: Version
    generation: Version


class NodeChildStarted(Message):
    node: NodePath
    child_run_id: RunId
    kind: RunKind


class IterationStarted(Message):
    node: NodePath
    index: Count


class IterationCompleted(Message):
    node: NodePath
    index: Count
    status: Literal["ok", "failed", "dropped", "cancelled"]


class Decision(Message):
    id: NodeId
    label: str


class HumanRequested(Message):
    """节点没有输入时 input 和 input_ref 都没有。"""

    node: NodePath
    decisions: Annotated[list[Decision], Field(min_length=1, max_length=8)]
    form: Omissible[ObjectDescriptor] = None
    input: Omissible[FreeObject] = None
    input_ref: Omissible[BlobRef] = None
    expires_at: Omissible[Timestamp] = None

    @model_validator(mode="after")
    def _check_input(self) -> Self:
        if self.input is not None and self.input_ref is not None:
            raise ValueError("input 和 input_ref 只能写一个")
        return self


class HumanResolved(Message):
    node: NodePath
    decision: NodeId
    by: NonEmpty
    payload: Omissible[FreeObject] = None


class TimerSet(Message):
    timer_id: TimerId
    node: NodePath
    purpose: Literal["retry", "timeout", "human_timeout", "wait"]
    fire_at: Timestamp


class TimerFired(Message):
    timer_id: TimerId


class TimerCancelled(Message):
    timer_id: TimerId


class RunCancelRequested(Message):
    by: NonEmpty
    reason: Omissible[str] = None


class RunCompleted(Message):
    """工作流运行写 outputs 或 outputs_ref，智能体运行写 output。"""

    outputs: Omissible[FreeObject] = None
    outputs_ref: Omissible[BlobRef] = None
    output: Omissible[str] = None
    # 模型因为长度上限停下，只和 output 一起写
    truncated: Omissible[Yes] = None

    @model_validator(mode="after")
    def _check_output(self) -> Self:
        if self.output is None:
            _exactly_one(self, "outputs")
            if self.truncated:
                raise ValueError("truncated 只能和 output 一起写")
        elif self.model_fields_set & {"outputs", "outputs_ref"}:
            raise ValueError("output 和 outputs 只能写一种")
        return self


class RunError(Message):
    code: NonEmpty
    message: str
    # 只有工作流运行会写
    node: Omissible[NodePath] = None
    # 只有智能体运行会写
    details: Omissible[FreeObject] = None

    @model_validator(mode="after")
    def _check_source(self) -> Self:
        if self.node is not None and self.details is not None:
            raise ValueError("node 和 details 不会一起出现")
        return self


class RunFailed(Message):
    error: RunError


class RunCancelled(Message):
    pass


# endregion

# region 智能体运行的事件


class MessageDelta(Message):
    message_id: MessageId
    delta: NonEmpty


class MessageCompleted(Message):
    message_id: MessageId
    content: NonEmpty


class ToolRequested(Message):
    """模型给的参数不是合法 JSON 时 arguments 是 None，原文在 raw_arguments。"""

    call_id: CallId
    name: str
    arguments: FreeObject | None
    raw_arguments: Omissible[str] = None

    @model_validator(mode="after")
    def _check_arguments(self) -> Self:
        if self.arguments is None and self.raw_arguments is None:
            raise ValueError("arguments 是 null 时要有 raw_arguments")
        return self


class ToolApprovalRequired(Message):
    call_id: CallId
    name: NonEmpty
    arguments: FreeObject


class ToolApprovalResolved(Message):
    call_id: CallId
    decision: Literal["approve", "reject"]
    arguments: FreeObject


class ToolCompleted(Message):
    call_id: CallId
    result: FreeValue


class ToolError(Message):
    code: NonEmpty
    message: str


class ToolFailed(Message):
    call_id: CallId
    error: ToolError


Word = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z_]*$")]


class ContextSegment(Message):
    """trimmed、overridden_by、inactive 至多带一个，带了就是没进这次请求。"""

    # 不是枚举，不认识的照常列出来
    kind: Word
    source: NonEmpty
    scope: Omissible[Scope] = None
    version: Omissible[Version] = None
    hash: Omissible[Hash] = None
    # 这一段正文的码点数
    chars: Count
    pinned: Omissible[Yes] = None
    trimmed: Omissible[Yes] = None
    overridden_by: Omissible[Literal["workspace", "agent"]] = None
    inactive: Omissible[Word] = None

    @model_validator(mode="after")
    def _check_marks(self) -> Self:
        if len(self.model_fields_set & {"trimmed", "overridden_by", "inactive"}) > 1:
            raise ValueError("trimmed、overridden_by、inactive 至多带一个")
        return self


class ContextAssembled(Message):
    """一步请求的上下文，segments 按发给模型的先后排。"""

    step: Count
    budget_chars: Count
    segments: list[ContextSegment]


class DecidingRule(Message):
    name: AssetName
    version: Version
    scope: Scope


class GuardDecided(Message):
    call_id: CallId
    tool: NonEmpty
    effect: Literal["allow", "confirm", "deny"]
    # 起作用的那条规则，没有规则命中时没有
    rule: Omissible[DecidingRule] = None


class SkillLoaded(Message):
    name: NonEmpty
    version: Version
    # 2 是正文，3 是附带的文件
    layer: Annotated[int, Field(ge=2, le=3)]
    chars: Count
    by: Literal["model", "user"]


# endregion

# 认识的事件类型和它的载荷；不在里面的类型照样收下
EVENT_DATA: dict[str, type[Message]] = {
    "run.started": RunStarted,
    "node.scheduled": NodeScheduled,
    "node.started": NodeStarted,
    "node.completed": NodeCompleted,
    "node.failed": NodeFailed,
    "node.skipped": NodeSkipped,
    "node.cancelled": NodeCancelled,
    "node.lease_expired": NodeLeaseExpired,
    "node.child_started": NodeChildStarted,
    "iteration.started": IterationStarted,
    "iteration.completed": IterationCompleted,
    "human.requested": HumanRequested,
    "human.resolved": HumanResolved,
    "timer.set": TimerSet,
    "timer.fired": TimerFired,
    "timer.cancelled": TimerCancelled,
    "run.cancel_requested": RunCancelRequested,
    "run.completed": RunCompleted,
    "run.failed": RunFailed,
    "run.cancelled": RunCancelled,
    "message.delta": MessageDelta,
    "message.completed": MessageCompleted,
    "tool.requested": ToolRequested,
    "tool.approval_required": ToolApprovalRequired,
    "tool.approval_resolved": ToolApprovalResolved,
    "tool.completed": ToolCompleted,
    "tool.failed": ToolFailed,
    "context.assembled": ContextAssembled,
    "guard.decided": GuardDecided,
    "skill.loaded": SkillLoaded,
}


class Event(Message):
    """事件的信封。data 留着原文，用 payload() 取成对应的类型。"""

    seq: Version
    run_id: RunId
    type: Annotated[str, StringConstraints(pattern=r"^[a-z]+(\.[a-z_]+)+$")]
    at: Timestamp
    data: FreeObject

    @model_validator(mode="after")
    def _check_data(self) -> Self:
        self.payload()
        return self

    def payload(self) -> Message | None:
        """这条事件的载荷，类型见 EVENT_DATA；不认识的事件类型是 None。"""
        model = EVENT_DATA.get(self.type)
        # 载荷里也有资产那样的类型（人工节点的 form），在事件里同样忽略不认识的字段
        return None if model is None else model.model_validate(self.data, extra="ignore")

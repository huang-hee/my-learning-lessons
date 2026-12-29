"""执行器协议的请求和响应。"""

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from studio_contracts.base import (
    Count,
    ExecutorId,
    FreeObject,
    IdempotencyKey,
    Message,
    NodePath,
    NodeType,
    NonEmpty,
    Omissible,
    Params,
    PortName,
    RunId,
    TaskId,
    TaskKind,
    Timestamp,
    ToolSelector,
    Traceparent,
    Version,
    Yes,
)
from studio_contracts.events import CancelReason, LockedAsset


class ClaimRequest(Message):
    executor_id: ExecutorId
    # 完整的任务类型，或以 /* 结尾的前缀
    kinds: Annotated[list[ToolSelector], Field(min_length=1, max_length=32)]
    max_tasks: Annotated[int, Field(ge=1, le=16)]
    wait_ms: Annotated[int, Field(ge=0, le=30_000)]


class TaskContext(Message):
    workspace_id: NonEmpty
    depth: Count
    locked: list[LockedAsset]
    traceparent: Omissible[Traceparent] = None


class Task(Message):
    task_id: TaskId
    run_id: RunId
    node: NodePath
    node_type: NodeType
    type_version: Version
    kind: TaskKind
    attempt: Version
    generation: Version
    idempotency_key: IdempotencyKey
    lease_ms: Version
    lease_expires_at: Timestamp
    deadline_at: Timestamp
    params: Params
    input: FreeObject
    context: TaskContext


class ClaimResponse(Message):
    tasks: Annotated[list[Task], Field(max_length=16)]


class Progress(Message):
    message: str


class HeartbeatRequest(Message):
    executor_id: ExecutorId
    generation: Version
    progress: Omissible[Progress] = None


class HeartbeatResponse(Message):
    lease_expires_at: Timestamp
    cancel: bool
    cancel_reason: Omissible[CancelReason] = None

    @model_validator(mode="after")
    def _check_reason(self) -> Self:
        if self.cancel != (self.cancel_reason is not None):
            raise ValueError("cancel 为真时要有 cancel_reason，为假时不能有")
        return self


class CompleteRequest(Message):
    executor_id: ExecutorId
    generation: Version
    port: PortName
    output: FreeObject
    # 智能体节点起的那次运行
    child_run_id: Omissible[RunId] = None


class TaskError(Message):
    code: NonEmpty
    message: str
    retryable: bool
    details: Omissible[FreeObject] = None


class FailRequest(Message):
    executor_id: ExecutorId
    generation: Version
    error: TaskError


class AcceptedResponse(Message):
    accepted: Yes


ProtocolErrorCode = Literal[
    "invalid_request",
    "unauthorized",
    "not_found",
    "stale_generation",
    "task_cancelled",
    "result_conflict",
    "task_finished",
    "output_too_large",
]


class ErrorBody(Message):
    # 引擎现在写的是 ProtocolErrorCode 里的几种；读到不认识的照常收下，不认识的 409 当作放弃这个任务
    code: NonEmpty
    message: str
    details: Omissible[FreeObject] = None


class ErrorResponse(Message):
    error: ErrorBody

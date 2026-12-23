"""一次任务的状态：历史、账本、停在哪里。放在循环外面，循环中断了它还在。"""

import json
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from chat import ChatMessage, Choice, ModelError, Usage
from desk import Definitions, JsonObject, tool_definitions, tool_error

INSTRUCTIONS = """你是一个办公助手，可以查天气、存草稿、发邮件和发公告。
- 工具返回 error 时，按说明改正，或者告诉用户没做成。不要编造结果。
- 信息够了就直接回答，不要重复做同一件事。"""


# region limits
@dataclass(frozen=True)
class Limits:
    steps: int = 8  # 最多请求几次模型，重试也算
    micro_yuan: int = 200_000  # 总费用，单位微元。1 元是一百万微元
    seconds: float = 60  # 从开始运行到停下，最多多少秒
    retries: int = 2  # 同一个动作失败后最多重试几次
    output_tokens: int = 1000  # 每次请求的输出上限
    same_rounds: int = 3  # 连续几轮调用和结果都一样就停
    failed_rounds: int = 3  # 连续几轮工具全部失败就停


# endregion limits


# region attempt
type AttemptStatus = Literal[
    "started",  # 已经发出，还没有下文。运行被打断时会停在这个状态
    "ok",
    "failed",  # 明确失败，不再重试
    "transient",  # 临时失败，可以重试
    "uncertain_write",  # 写入没收到回应，不知道做了没有
]


@dataclass
class Attempt:
    """账本的一行：实际发起的一次模型请求，或者一次工具执行。"""

    kind: Literal["model", "read", "write"]
    label: str
    reserved: int = 0  # 发起之前按最坏情况预留的费用，微元
    status: AttemptStatus = "started"
    usage: Usage | None = None


# endregion attempt


# region approval
@dataclass
class Approval:
    """一次确认：什么时候问的，谁在什么时候怎么决定的。不放参数的内容。"""

    seq: int  # 追踪里的序号和编号，决定之后接着用
    span_id: str
    name: str
    asked_at_ms: float
    decided_at_ms: float = 0
    approved: bool | None = None  # None 表示还没决定
    decided_by: str = ""  # 用户编号，不是姓名和邮箱
    changed: tuple[str, ...] = ()  # 用户改了哪几个参数


# endregion approval


# region pending
@dataclass
class Pending:
    """一条带调用的回复，结果还没有收齐。收齐之前不写进 messages。"""

    assistant: ChatMessage
    results: dict[str, JsonObject] = field(default_factory=dict)  # 已经有结果的
    decisions: dict[str, bool] = field(default_factory=dict)  # 用户对某个调用的决定
    waiting: list[str] = field(default_factory=list)  # 等用户确认的
    unsure: set[str] = field(default_factory=set)  # 发出去了、还不知道结果的写入


# endregion pending


# region run
type Status = Literal[
    "running",
    "completed",
    "refused",
    "incomplete",
    "step_limit",
    "budget",
    "timeout",
    "cancelled",
    "failed",
    "repeated",
    "tool_failures",
    "waiting_approval",
    "uncertain_write",
]


@dataclass
class Run:
    id: str
    messages: list[ChatMessage]  # 始终合法
    status: Status = "running"
    answer: str | None = None
    error: ModelError | None = None  # 最近一次请求模型失败的原因，成功后清掉
    dropped: Choice | None = None  # 拒绝或没写完的回复，不进 messages
    pending: Pending | None = None
    ledger: list[Attempt] = field(default_factory=list)
    rounds: list[tuple[str, bool]] = field(default_factory=list)  # 每轮的指纹，是否全部失败
    last_seq: int = 0  # 追踪记到第几个步骤，接着跑时往下数
    approvals: dict[str, Approval] = field(default_factory=dict)  # 还没写完的确认，按调用 ID


# endregion run


def start_run(prompt: str, history: Sequence[ChatMessage] = ()) -> Run:
    messages: list[ChatMessage] = [*history] or [{"role": "system", "content": INSTRUCTIONS}]
    messages.append({"role": "user", "content": prompt})
    return Run(uuid.uuid4().hex, messages)


# region human
def decide(
    run: Run, call_id: str, approved: bool, *, by: str = "", changed: Sequence[str] = ()
) -> None:
    """用户点了同意或拒绝。之后再调用一次 run_agent 接着跑。"""
    if run.pending is None or call_id not in run.pending.waiting:
        raise ValueError(f"{call_id} 没有在等确认")
    run.pending.decisions[call_id] = approved
    if approval := run.approvals.get(call_id):  # 开着追踪，记下谁在什么时候决定的
        approval.approved, approval.decided_by = approved, by
        approval.decided_at_ms, approval.changed = time.time() * 1000, tuple(changed)


def settle(run: Run, call_id: str, result: JsonObject) -> None:
    """人工核对过了，把查到的结果补上。没有发出去时，补一条 tool_error。"""
    if run.pending is None or call_id not in run.pending.unsure:
        raise ValueError(f"{call_id} 没有在等核对")
    run.pending.unsure.remove(call_id)
    run.pending.results[call_id] = result


# endregion human


# region reserve
def reserve(
    messages: Sequence[ChatMessage], output_tokens: int, definitions: Definitions | None = None
) -> int:
    """这次请求最多可能花多少微元。输入按字符数估，输出按上限算。"""
    body = {"messages": messages, "tools": (definitions or tool_definitions)()}
    characters = len(json.dumps(body, ensure_ascii=False))
    return 2 * characters + 8 * output_tokens


# endregion reserve

REJECTED = tool_error("tool_rejected", "用户没有同意，这一步没有执行。")
UNAVAILABLE = tool_error("tool_unavailable", "试了几次都没有回应，换个办法，或告诉用户查不到。")

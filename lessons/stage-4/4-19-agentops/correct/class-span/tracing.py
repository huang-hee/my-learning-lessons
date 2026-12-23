"""追踪：把一次任务里的每一步记成一个 span，任务停下时一起交出去。"""

# region imports
import asyncio
import logging
import re
import secrets
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Literal, Protocol

logger = logging.getLogger(__name__)
# endregion imports

# region kinds
type Kind = Literal[
    "run",  # 从开始（或接着跑）到停下的一段，最上面一层
    "model",  # 问一次模型，可能包含几次重试
    "request",  # 实际发出的一次请求，对应账本的一行
    "tool",  # 模型要求的一次工具调用
    "execution",  # 工具实际执行的一次，对应账本的一行
    "approval",  # 等用户确认一个调用，也在最上面一层
]
type SpanStatus = Literal["ok", "error", "cancelled", "waiting"]
type Value = str | int
# endregion kinds

# region names
# 登记过的步骤名。加了工具，要在这里登记
NAMES = frozenset(
    {
        *("agent", "chat", "unknown_tool"),
        *("get_weather", "get_salary", "calculator"),
        *("save_draft", "send_email", "publish_notice"),
    }
)
# endregion names

# region codes
# 登记过的错误码。加了工具或停止原因，要在这里登记，否则追踪里只看得到长度
CODES = frozenset(
    {
        *("llm_error", "llm_timeout", "llm_rate_limited"),
        *("llm_quota_exhausted", "llm_stream_interrupted"),
        *("unknown_tool", "invalid_json", "invalid_arguments", "weather_unavailable"),
        *("tool_rejected", "tool_unavailable", "tool_error"),
        *("completed", "refused", "incomplete", "step_limit", "budget", "timeout", "cancelled"),
        *("failed", "repeated", "tool_failures", "waiting_approval", "uncertain_write", "running"),
    }
)
# endregion codes

# region attributes
LABEL = re.compile(r"[a-z][a-z0-9._:/-]{0,39}")  # 自己起的编号和版本号，只用小写
# 账号编号：user-7 这样的，或者 UUID。按自己系统的格式改，不要放宽到「任意字母数字」
USER_ID = re.compile(r"user-[0-9]{1,8}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
CALL_ID = re.compile(r"(call|toolu)_[A-Za-z0-9_-]{1,64}")  # 模型服务给的

# 能进追踪的字段和它的取值。问题、回答、提示词、工具的参数和结果都不在里面
ATTRIBUTES: dict[str, type[int] | re.Pattern[str] | frozenset[str]] = {
    # run
    "prompt_version": LABEL,
    "model_name": LABEL,
    "run_status": CODES,
    # request，execution 也有 attempt
    "attempt": int,
    "finish_reason": frozenset({"stop", "length", "tool_calls", "content_filter"}),
    "input_tokens": int,  # 输入总数，下面两种也算在里面
    "cached_tokens": int,  # 从缓存里读的
    "cache_write_tokens": int,  # 写进缓存的
    "output_tokens": int,
    # tool，approval 也有 call_id
    "call_id": CALL_ID,
    "tool_kind": frozenset({"read", "write"}),
    # approval
    "decision": frozenset({"approved", "rejected"}),
    "decided_by": USER_ID,
    "changed": re.compile(r"[a-z_]{1,32}(,[a-z_]{1,32}){0,9}"),  # 改了哪几个参数，只有名字
}


def listed(value: str, rule: re.Pattern[str] | frozenset[str]) -> str:
    """登记过的原样返回，其余只说有多长。"""
    known = value in rule if isinstance(rule, frozenset) else rule.fullmatch(value)
    return value if known else f"unlisted({len(value)})"


# endregion attributes


# region span-type
@dataclass
class Span:
    run_id: str  # 哪一次任务，就是 Run.id
    trace_id: str  # 哪一次网络请求带来的
    span_id: str
    parent_id: str | None  # 最上面一层是 None
    seq: int  # 这次任务里的第几个步骤，从 1 开始
    kind: Kind
    name: str
    started_at_ms: float  # 从 1970 年算起的毫秒数，和 Date.now() 一样
    duration_ms: float = 0
    status: SpanStatus = "ok"
    error: str | None = None  # 错误码，不放报错原文
    attributes: dict[str, Value] = field(default_factory=dict)

    def set(self, **attributes: Value | None) -> None:
        """记几个字段。没登记的字段丢掉，取值不对的只记长度。"""
        for key, value in attributes.items():
            rule = ATTRIBUTES.get(key)
            if rule is None:
                logger.warning("追踪不收这个字段：%s", key)
            elif isinstance(value, int) and rule is int:
                self.attributes[key] = value
            elif isinstance(value, str) and not isinstance(rule, type):
                self.attributes[key] = listed(value, rule)

    def fail(self, error: str | BaseException) -> None:
        """标成出错。异常自带错误码就用它，没有就用类名。"""
        while isinstance(error, BaseExceptionGroup):
            error = error.exceptions[0]  # TaskGroup 会把异常包一层
        code = error if isinstance(error, str) else getattr(error, "code", None)
        self.status = "error"
        self.error = listed(code, CODES) if isinstance(code, str) else type(error).__name__


# endregion span-type


# region trace-type
class Numbered(Protocol):
    """能被追踪的任务。Run 就符合：有编号，记得上一个步骤的序号。"""

    id: str
    last_seq: int


type Export = Callable[[list[Span]], None]


@dataclass
class Trace:
    """正在记录的一段。"""

    run: Numbered
    trace_id: str
    clock: Callable[[], float]  # 只往前走的钟，单位秒
    began: float  # 这一段开始时 clock 的读数
    began_at_ms: float  # 这一段开始时的日期时间，单位毫秒
    spans: list[Span] = field(default_factory=list)  # 已经结束的步骤

    def now_ms(self) -> float:
        """开始的时刻加上经过的时间。系统时间中途被校准也不影响。"""
        return self.began_at_ms + (self.clock() - self.began) * 1000

    def new_span(self, parent_id: str | None, kind: Kind, name: str) -> Span:
        """名字也要登记过，否则只记长度。"""
        self.run.last_seq += 1
        ids = (self.run.id, self.trace_id, secrets.token_hex(8), parent_id, self.run.last_seq)
        return Span(*ids, kind, listed(name, NAMES), self.now_ms())


# 现在在哪次追踪的哪个步骤里。None 表示没有在追踪
current: ContextVar[tuple[Trace, str | None] | None] = ContextVar("current", default=None)
# endregion trace-type


# region traceparent
TRACEPARENT = re.compile(r"00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}")


def request_trace_id(traceparent: str | None) -> str:
    """请求头里的追踪编号。没有或格式不对时，自己生成一个。"""
    found = TRACEPARENT.fullmatch(traceparent or "")
    if found is None or set(found[1]) == {"0"} or set(found[2]) == {"0"}:
        return secrets.token_hex(16)
    return found[1]


# endregion traceparent


# region span
class span:
    """记一个步骤，挂在当前步骤下面。没有在追踪时什么都不留下。"""

    def __init__(self, kind: Kind, name: str, **attributes: Value | None) -> None:
        self.asked = (kind, name)
        self.attributes = attributes
        self.place = current.get()

    def __enter__(self) -> Span:
        if self.place is None:
            return Span("", "", "", None, 0, *self.asked, 0)
        self.step = self.place[0].new_span(self.place[1], *self.asked)
        self.step.set(**self.attributes)
        self.token = current.set((self.place[0], self.step.span_id))
        return self.step

    def __exit__(
        self, kind: type[BaseException] | None, error: BaseException | None, _: object
    ) -> None:
        if self.place is None:
            return
        current.reset(self.token)
        if isinstance(error, asyncio.CancelledError):
            self.step.status = "cancelled"
        elif error is not None:
            self.step.fail(error)
        self.step.duration_ms = self.place[0].now_ms() - self.step.started_at_ms
        self.place[0].spans.append(self.step)


# endregion span


# region trace
@contextmanager
def trace(
    run: Numbered,
    name: str,
    export: Export,
    *,
    traceparent: str | None = None,
    clock: Callable[[], float] = time.perf_counter,
    wall: Callable[[], float] = time.time,
) -> Iterator[Span]:
    """开始追踪一段，停下时把全部步骤交给 export。"""
    trace_id = request_trace_id(traceparent)
    active = Trace(run, trace_id, clock, clock(), wall() * 1000)
    token = current.set((active, None))
    try:
        with span("run", name) as root:
            yield root
    finally:
        current.reset(token)
        try:
            export(active.spans)
        except Exception:
            logger.exception("追踪没有写出去 run_id=%s", run.id)


# endregion trace

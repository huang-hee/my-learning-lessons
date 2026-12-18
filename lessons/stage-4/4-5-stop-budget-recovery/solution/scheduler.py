import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from time import monotonic
from typing import Literal

CallKind = Literal["model", "read", "write"]
Status = Literal["ok", "transient", "failed", "uncertain_write", "timeout", "cancelled"]
Stop = Literal["completed", "steps", "budget", "failed", "uncertain_write", "timeout"]


@dataclass(frozen=True)
class Limits:
    steps: int
    micro_yuan: int
    seconds: float
    retries: int


@dataclass(frozen=True)
class Usage:
    input_tokens: int
    output_tokens: int


@dataclass(frozen=True)
class Call:
    label: str
    kind: CallKind
    reserve_micro_yuan: int = 0


@dataclass(frozen=True)
class Reply:
    value: str
    usage: Usage | None = None


class CallFailed(Exception):
    def __init__(self, *, transient: bool = False, usage: Usage | None = None) -> None:
        super().__init__("调用失败")
        self.transient = transient
        self.usage = usage


# #region attempt
@dataclass(frozen=True)
class Attempt:
    call: Call
    status: Status
    usage: Usage | None
    value: str | None = None


Plan = Callable[[Sequence[Attempt]], Call | None]
Invoke = Callable[[Call], Awaitable[Reply]]
# #endregion attempt


# #region charge
def charged(row: Attempt) -> int:
    """返回这一行占用的预算，单位是微元。"""
    if row.usage is None:
        return row.call.reserve_micro_yuan
    return 2 * row.usage.input_tokens + 8 * row.usage.output_tokens


# #endregion charge


# #region retry
def retry_allowed(row: Attempt, used: int, limit: int) -> bool:
    return row.status == "transient" and row.call.kind != "write" and used < limit


# #endregion retry


# #region perform
async def perform(call: Call, invoke: Invoke, ledger: list[Attempt], remaining: float) -> Attempt:
    timer = asyncio.timeout(remaining)
    try:
        async with timer:
            reply = await invoke(call)
        row = Attempt(call, "ok", reply.usage, reply.value)
    except CallFailed as error:
        if call.kind == "write" and error.transient:
            row = Attempt(call, "uncertain_write", error.usage)
        else:
            status: Status = "transient" if error.transient else "failed"
            row = Attempt(call, status, error.usage)
    except TimeoutError:
        if not timer.expired():
            raise
        row = Attempt(call, "timeout", None)
    except asyncio.CancelledError:
        ledger.append(Attempt(call, "cancelled", None))
        raise
    ledger.append(row)
    return row


# #endregion perform


# #region run
async def run(
    plan: Plan,
    invoke: Invoke,
    limits: Limits,
    ledger: list[Attempt],
    *,
    now: Callable[[], float] = monotonic,
) -> Stop:
    deadline = now() + limits.seconds
    call = plan(tuple(ledger))
    used = 0
    while call is not None:
        spent = sum(charged(row) for row in ledger)
        if len(ledger) >= limits.steps:
            return "steps"
        if spent + call.reserve_micro_yuan > limits.micro_yuan:
            return "budget"

        remaining = deadline - now()
        if remaining <= 0:
            return "timeout"

        row = await perform(call, invoke, ledger, remaining)
        if spent + charged(row) > limits.micro_yuan:
            return "budget"
        if now() >= deadline:
            return "timeout"
        if row.status == "ok":
            call = plan(tuple(ledger))
            used = 0
        elif retry_allowed(row, used, limits.retries):
            used += 1
        elif row.status in ("uncertain_write", "timeout"):
            return row.status
        else:
            return "failed"
    return "completed"


# #endregion run

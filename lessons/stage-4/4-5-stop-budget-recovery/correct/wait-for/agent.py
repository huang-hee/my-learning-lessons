"""不会失控的 Agent 循环：有预算、会重试、能取消、停下之后能接着跑。"""

# region imports
import asyncio
import json
import random
import time
from collections.abc import Awaitable, Callable

from chat import ChatMessage, Choice, Model, ModelError, judge_reply, read_tool_calls
from desk import Definitions, JsonObject, ToolDesk, ToolInterrupted
from state import (
    REJECTED,
    UNAVAILABLE,
    Attempt,
    Limits,
    Pending,
    Run,
    Status,
    reserve,
)

# 请求之前决定发哪些消息，默认发 run.messages 的全部
type Prepare = Callable[[Run], Awaitable[list[ChatMessage]]]
# endregion imports


# region charged
def charged(row: Attempt) -> int:
    """这一行占用多少微元。没有上报用量时，占用预留的数。"""
    if row.usage is None:
        return row.reserved
    return 2 * row.usage.input_tokens + 8 * row.usage.output_tokens


# endregion charged


# region transient
RETRY_STATUS = frozenset({408, 429, 500, 502, 503, 504, 529})


def is_transient(error: ModelError) -> bool:
    if error.code in {"llm_quota_exhausted"}:
        return False
    return error.status is None or error.status in RETRY_STATUS


# endregion transient


# region delay
def retry_delay(error: ModelError, used: int, limits: Limits, remaining: float) -> float | None:
    if not is_transient(error) or used + 1 > limits.retries:
        return None
    seconds = error.retry_after if error.retry_after is not None else backoff(used)
    if seconds >= remaining:
        return None
    return seconds


def backoff(used: int) -> float:
    ceiling = min(0.5 * (1 << used), 10)
    return ceiling / 2 + random.random() * ceiling / 2


# endregion delay


# region check-limits
def check_limits(run: Run, reserved: int, limits: Limits) -> Status | None:
    """步数或预算不够再请求一次时，返回停下的原因。"""
    if sum(row.kind == "model" for row in run.ledger) >= limits.steps:
        return "step_limit"
    if sum(map(charged, run.ledger)) + reserved > limits.micro_yuan:
        return "budget"
    return None


# endregion check-limits


# region call-model
async def call_model(
    run: Run,
    model: Model,
    limits: Limits,
    deadline: float,
    messages: list[ChatMessage],
    definitions: Definitions | None,
) -> Choice | Status:
    """请求模型，临时失败就重试。返回一条回复，或者停下的原因。"""
    reserved = reserve(messages, limits.output_tokens, definitions)
    used = 0
    while True:
        if stopped := check_limits(run, reserved, limits):
            return stopped

        row = Attempt("model", "请求模型", reserved)
        run.ledger.append(row)
        try:
            choice = await model(messages, limits.output_tokens)
        except ModelError as error:
            run.error = error
            remaining = deadline - time.monotonic()
            delay = retry_delay(error, used, limits, remaining)
            if delay is None:
                row.status = "failed"
                return "failed"
            row.status = "transient"
            used += 1
            if check_limits(run, reserved, limits) is None:  # 没有下一次了，就不用等
                await asyncio.sleep(delay)
        else:
            row.status, row.usage, run.error = "ok", choice["usage"], None
            return choice


# endregion call-model


# region call-tool
async def call_tool(
    run: Run, pending: Pending, desk: ToolDesk, limits: Limits, call: tuple[str, str, str]
) -> bool:
    """执行一个调用，结果放进 pending.results。返回 False 表示写入结果不明。"""
    call_id, name, arguments = call
    tool = desk.tools.get(name)
    kind = tool.kind if tool else "read"
    repeatable = tool is None or tool.kind == "read" or tool.idempotent
    key = f"{run.id}:{len(run.messages)}:{call_id}"  # 重试和续跑时都不变

    if not repeatable:
        pending.unsure.add(call_id)  # 先记下，被打断了也知道它发出去过
    for used in range(limits.retries + 1 if repeatable else 1):
        if used:
            await asyncio.sleep(backoff(used - 1))
        row = Attempt(kind, name)
        run.ledger.append(row)
        try:
            result = await desk.call(name, arguments, key)
        except ToolInterrupted:
            row.status = "transient" if kind == "read" else "uncertain_write"
            continue
        row.status = "failed" if "error" in result else "ok"
        pending.results[call_id] = result
        pending.unsure.discard(call_id)
        return True

    if kind == "read":
        pending.results[call_id] = UNAVAILABLE
        return True
    return False


# endregion call-tool


# region finish-tools
async def finish_tools(run: Run, desk: ToolDesk, limits: Limits) -> Status | None:
    """收齐这批调用的结果，一次写进历史。收不齐就返回停下的原因。"""
    pending = run.pending
    if pending is None:
        return None
    calls = read_tool_calls(pending.assistant)
    if pending.unsure:
        return "uncertain_write"

    approval = {name for name, tool in desk.tools.items() if tool.needs_approval}
    pending.waiting = [
        call_id
        for call_id, name, _ in calls
        if name in approval and call_id not in pending.decisions
    ]
    for call_id, name, arguments in calls:
        if call_id in pending.results or call_id in pending.waiting:
            continue  # 有结果的不重做，等确认的一律不执行
        if pending.decisions.get(call_id) is False:
            pending.results[call_id] = REJECTED
            continue
        tool = desk.tools.get(name)
        if pending.waiting and tool and tool.kind == "write":
            continue  # 有别的调用在等确认，写入先不做，只读的照常
        if not await call_tool(run, pending, desk, limits, (call_id, name, arguments)):
            return "uncertain_write"
    if pending.waiting:
        return "waiting_approval"

    results: list[ChatMessage] = [
        {
            "role": "tool",
            "tool_call_id": call_id,
            "content": json.dumps(pending.results[call_id], ensure_ascii=False),
        }
        for call_id, _, _ in calls
    ]
    run.messages.extend([pending.assistant, *results])
    run.pending = None
    return check_rounds(run, limits, [(c[1:], pending.results[c[0]]) for c in calls])


# endregion finish-tools


# region check-rounds
def check_rounds(
    run: Run, limits: Limits, latest: list[tuple[tuple[str, ...], JsonObject]]
) -> Status | None:
    """连续几轮没有进展时，返回停下的原因。"""
    all_failed = all("error" in result for _, result in latest)
    run.rounds.append((json.dumps(latest, ensure_ascii=False), all_failed))

    same = run.rounds[-limits.same_rounds :]
    if len(same) == limits.same_rounds and len({fingerprint for fingerprint, _ in same}) == 1:
        return "repeated"
    failed = run.rounds[-limits.failed_rounds :]
    if len(failed) == limits.failed_rounds and all(is_failed for _, is_failed in failed):
        return "tool_failures"
    return None


# endregion check-rounds


# region advance
async def advance(
    run: Run,
    model: Model,
    desk: ToolDesk,
    limits: Limits,
    deadline: float,
    definitions: Definitions | None,
    prepare: Prepare | None,
) -> Status:
    """从现在的状态往下跑，直到有一个停下的原因。"""
    while True:
        if stopped := await finish_tools(run, desk, limits):
            return stopped

        messages = await prepare(run) if prepare else run.messages
        choice = await call_model(run, model, limits, deadline, messages, definitions)
        if isinstance(choice, str):
            return choice

        verdict = judge_reply(choice)
        if verdict == "tools":
            run.pending = Pending(choice["message"])
        elif verdict == "completed":
            run.messages.append(choice["message"])
            run.answer = choice["message"]["content"]
            return "completed"
        else:
            run.dropped = choice
            return verdict


# endregion advance


# region run
async def run_agent(
    run: Run,
    model: Model,
    desk: ToolDesk,
    limits: Limits,
    *,
    definitions: Definitions | None = None,
    prepare: Prepare | None = None,
) -> Run:
    if run.answer is not None:
        return run
    run.status, run.error, run.dropped = "running", None, None
    deadline = time.monotonic() + limits.seconds
    work = asyncio.create_task(advance(run, model, desk, limits, deadline, definitions, prepare))
    try:
        done, _ = await asyncio.wait({work}, timeout=limits.seconds)
    except asyncio.CancelledError:
        run.status = "cancelled"
        work.cancel()
        await asyncio.wait({work})
        raise
    if done:
        run.status = "failed" if work.exception() else work.result()
        work.result()  # 没预料到的异常在这里照常抛出
    else:
        work.cancel()
        await asyncio.wait({work})
        run.status = "timeout"
    return run


# endregion run

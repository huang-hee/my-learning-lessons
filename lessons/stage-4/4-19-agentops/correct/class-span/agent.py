"""4.5 的 Agent 循环，只读的工具改成同时执行，每一步都留下追踪。"""

# region imports
import asyncio
import json
import random
from collections.abc import Awaitable, Callable

from approvals import write_decisions, write_waits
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
from tracing import Export, Value, span, trace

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
def is_transient(error: ModelError) -> bool:
    """只有明确的临时错误才值得重试。"""
    if error.code == "llm_quota_exhausted":
        return False
    if error.status is None:
        return error.code in ("llm_timeout", "llm_stream_interrupted", "llm_error")
    return error.status in (408, 429) or error.status >= 500


# endregion transient


# region delay
def backoff(used: int) -> float:
    """第 used + 1 次重试之前等几秒：0.5、1、2……最多 8，再随机减掉最多一半。"""
    return min(8.0, 0.5 * 2.0**used) * random.uniform(0.5, 1)


def retry_delay(error: ModelError, used: int, limits: Limits, remaining: float) -> float | None:
    """还能重试就返回要等几秒，不能就返回 None。"""
    if used >= limits.retries or not is_transient(error):
        return None
    delay = backoff(used) if error.retry_after is None else error.retry_after
    return delay if delay < remaining else None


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
    with span("model", "chat") as step:
        while True:
            if stopped := check_limits(run, reserved, limits):
                step.fail(stopped)
                return stopped

            row = Attempt("model", "请求模型", reserved)
            run.ledger.append(row)
            try:
                with span("request", "chat", attempt=used + 1) as request:
                    choice = await model(messages, limits.output_tokens)
                usage = choice["usage"]
                request.set(
                    finish_reason=choice["finish_reason"],
                    input_tokens=usage.input_tokens if usage else None,
                    cached_tokens=usage.cached_tokens if usage else None,
                    cache_write_tokens=usage.cache_write_tokens if usage else None,
                    output_tokens=usage.output_tokens if usage else None,
                )
            except ModelError as error:
                run.error = error
                remaining = deadline - asyncio.get_running_loop().time()
                delay = retry_delay(error, used, limits, remaining)
                if delay is None:
                    row.status = "failed"
                    step.fail(error.code)
                    return "failed"
                row.status = "transient"
                used += 1
                if check_limits(run, reserved, limits) is None:  # 没有下一次了，就不用等
                    await asyncio.sleep(delay)
            else:
                row.status, row.usage, run.error = "ok", choice["usage"], None
                return choice


# endregion call-model


# region failure
def failure(result: JsonObject) -> str | None:
    """工具明确说失败时，取出错误码。成功时返回 None。"""
    if "error" not in result:
        return None
    error = result["error"]
    code = error.get("code") if isinstance(error, dict) else None
    return code if isinstance(code, str) else "tool_error"


# endregion failure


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
    known = name if tool else "unknown_tool"  # 模型编出来的名字不写进追踪

    with span("tool", known, call_id=call_id, tool_kind=kind) as step:
        if not repeatable:
            pending.unsure.add(call_id)  # 先记下，被打断了也知道它发出去过
        for used in range(limits.retries + 1 if repeatable else 1):
            if used:
                await asyncio.sleep(backoff(used - 1))
            row = Attempt(kind, name)
            run.ledger.append(row)
            try:
                with span("execution", known, attempt=used + 1) as execution:
                    result = await desk.call(name, arguments, key)
                    code = failure(result)
                    if code:
                        execution.fail(code)
            except ToolInterrupted:
                row.status = "transient" if kind == "read" else "uncertain_write"
                continue
            row.status = "failed" if code else "ok"
            if code:
                step.fail(code)
            pending.results[call_id] = result
            pending.unsure.discard(call_id)
            return True

        if kind == "read":
            step.fail("tool_unavailable")
            pending.results[call_id] = UNAVAILABLE
            return True
        step.fail("uncertain_write")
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
    reads = [
        call
        for call in calls
        if call[0] not in pending.results
        and call[0] not in pending.waiting
        and (call[1] not in desk.tools or desk.tools[call[1]].kind == "read")
        and pending.decisions.get(call[0]) is not False
    ]
    async with asyncio.TaskGroup() as group:  # 只读的同时执行，写入在下面逐个来
        for call in reads:
            group.create_task(call_tool(run, pending, desk, limits, call))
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
    """跑到停下为止，结果写在 run 上。停下之后再调用一次，就是接着跑。"""
    if run.status == "completed":
        return run
    run.status, run.error, run.dropped = "running", None, None
    deadline = asyncio.get_running_loop().time() + limits.seconds
    timer = asyncio.timeout_at(deadline)
    try:
        async with timer:
            run.status = await advance(run, model, desk, limits, deadline, definitions, prepare)
    except TimeoutError:
        if not timer.expired():
            run.status = "failed"
            raise
        run.status = "timeout"
    except asyncio.CancelledError:
        run.status = "cancelled"
        raise
    except Exception:
        run.status = "failed"
        raise
    return run


# endregion run


# region run-traced
FAILED: set[Status] = {
    *("failed", "timeout", "budget", "step_limit"),
    *("incomplete", "repeated", "tool_failures"),
}


async def run_traced(
    run: Run,
    model: Model,
    desk: ToolDesk,
    limits: Limits,
    export: Export,
    *,
    traceparent: str | None = None,
    **about: Value,
) -> Run:
    """调用一次 run_agent，把这一段的追踪交给 export。about 是版本这类说明。"""
    with trace(run, "agent", export, traceparent=traceparent) as root:
        root.set(**about)
        write_decisions(run)
        try:
            return await run_agent(run, model, desk, limits)
        finally:
            root.set(run_status=run.status)
            if run.status in FAILED:
                # 预算、步数、超时各有自己的原因，前面那次请求的错误留在 request 上
                root.fail(run.error if run.status == "failed" and run.error else run.status)
            write_waits(run)


# endregion run-traced

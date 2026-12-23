"""不会失控的 Agent 循环：有预算、会重试、能取消、停下之后能接着跑。"""

# region imports
import asyncio
import random
from collections.abc import Awaitable, Callable

from chat import ChatMessage, Choice, Model, ModelError, judge_reply
from desk import Definitions, JsonObject, ToolDesk
from state import (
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
    while True:
        if stopped := check_limits(run, reserved, limits):
            return stopped

        row = Attempt("model", "请求模型", reserved)
        run.ledger.append(row)
        try:
            choice = await model(messages, limits.output_tokens)
        except ModelError as error:
            run.error = error
            remaining = deadline - asyncio.get_running_loop().time()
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
    return False


# endregion call-tool


# region finish-tools
async def finish_tools(run: Run, desk: ToolDesk, limits: Limits) -> Status | None:
    """收齐这批调用的结果，一次写进历史。收不齐就返回停下的原因。"""
    return "failed" if run.pending else None


# endregion finish-tools


# region check-rounds
def check_rounds(
    run: Run, limits: Limits, latest: list[tuple[tuple[str, ...], JsonObject]]
) -> Status | None:
    """连续几轮没有进展时，返回停下的原因。"""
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
    deadline = asyncio.get_running_loop().time() + limits.seconds
    run.status = await advance(run, model, desk, limits, deadline, definitions, prepare)
    return run


# endregion run

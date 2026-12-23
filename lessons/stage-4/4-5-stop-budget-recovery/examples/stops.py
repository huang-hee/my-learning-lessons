"""把每一种停止条件都触发一次，再放宽限制接着跑。请求本机的模拟模型。"""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass, field

import use_solution  # noqa: F401
from agent import run_agent
from chat import ChatMessage, Choice, Model, chat_model
from desk import Desk, Fault
from history import find_problem
from lesson_kit import start_mock_llm
from state import Limits, Run, decide, settle, start_run


def tool(name: str, field_name: str, value: str) -> str:
    return f'[[scenario:call-tool]] {{"name":"{name}","arguments":{{"{field_name}":"{value}"}}}}'


def approve(run: Run) -> None:
    assert run.pending
    for call_id in run.pending.waiting:
        decide(run, call_id, True)


def explain_more(run: Run) -> None:
    run.messages.append({"role": "user", "content": "不用再算了，直接说结果。"})


def confirm_sent(run: Run) -> None:
    assert run.pending
    for call_id in list(run.pending.unsure):
        settle(run, call_id, {"sent": True})


# region cases
@dataclass
class Case:
    title: str
    prompt: str
    limits: Limits = field(default_factory=Limits)
    faults: dict[str, list[Fault]] = field(default_factory=dict)
    before_resume: Callable[[Run], None] = lambda run: None


CASES = [
    Case("模型说完了", "[[scenario:default]]"),
    Case("模型拒绝回答", "[[scenario:refusal]]"),
    Case("回复被截断", "[[scenario:default]]", Limits(output_tokens=3)),
    Case("步数用完", tool("get_weather", "city", "上海"), Limits(steps=1)),
    Case("预算用完", tool("get_weather", "city", "上海"), Limits(micro_yuan=11_500)),
    Case(
        "总时限到了",
        tool("get_weather", "city", "上海"),
        Limits(seconds=0.3),
        {"get_weather": ["slow"]},
    ),
    Case("连续同样的调用", "[[scenario:tool-loop]]", before_resume=explain_more),
    Case("工具连续失败", tool("get_weather", "city", "杭州"), Limits(failed_rounds=1)),
    Case("模型服务报错", "[[scenario:server-error]]", Limits(retries=0)),
    Case("要用户确认", tool("publish_notice", "text", "周五休息"), before_resume=approve),
    Case(
        "写入没有回应",
        tool("send_email", "text", "周五休息"),
        faults={"send_email": ["lost_reply"]},
        before_resume=confirm_sent,
    ),
]
# endregion cases


# region play
async def play(case: Case, model: Model) -> None:
    run, desk = start_run(case.prompt), Desk(faults=case.faults)
    await run_agent(run, model, desk, case.limits)
    first, problem = run.status, find_problem(run.messages)
    case.before_resume(run)
    await run_agent(run, model, desk, Limits(retries=0))
    print(f"{case.title}：{first}，历史{problem or '合法'}，放宽后再跑：{run.status}")


# endregion play


async def cancelled(model: Model) -> None:
    """用户取消：取消会原样传出来，状态留在 run 上。"""
    run, desk = start_run(tool("get_weather", "city", "上海")), Desk()

    async def slow(messages: list[ChatMessage], max_output: int) -> Choice:
        await asyncio.sleep(3600)
        raise AssertionError("不会执行到这里")

    task = asyncio.create_task(run_agent(run, slow, desk, Limits()))
    await asyncio.sleep(0.05)
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        first, problem = run.status, find_problem(run.messages)
    await run_agent(run, model, desk, Limits())
    print(f"用户取消：{first}，历史{problem or '合法'}，再跑：{run.status}")


async def main(base_url: str) -> None:
    model = chat_model(base_url)
    for case in CASES:
        await play(case, model)
    await cancelled(model)


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))

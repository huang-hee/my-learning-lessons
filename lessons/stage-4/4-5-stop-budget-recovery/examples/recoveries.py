"""出错之后的三种办法：重试这一步，告诉模型让它换个办法，整个任务放弃。不请求模型。"""

import asyncio
import random
from collections import deque

import use_solution  # noqa: F401
from agent import run_agent
from chat import ChatMessage, Choice, Model, ModelError
from desk import Desk
from history import print_history
from show import answer, show_ledger, tool_call
from state import Limits, start_run


def scripted(*replies: Choice | ModelError) -> Model:
    waiting = deque(replies)

    async def ask(messages: list[ChatMessage], max_output: int) -> Choice:
        reply = waiting.popleft()
        if isinstance(reply, ModelError):
            raise reply
        return reply

    return ask


# region recoveries
CASES: list[tuple[str, Model, Desk]] = [
    (
        "重试这一步：天气服务断了一次",
        scripted(tool_call("get_weather", '{"city":"上海"}'), answer("上海 22 度，多云。")),
        Desk(faults={"get_weather": ["unreachable"]}),
    ),
    (
        "告诉模型：城市名写错了",
        scripted(
            tool_call("get_weather", '{"city":"上海市"}'),
            tool_call("get_weather", '{"city":"上海"}'),
            answer("上海 22 度，多云。"),
        ),
        Desk(),
    ),
    ("整个任务放弃：密钥不对", scripted(ModelError("llm_error", status=401)), Desk()),
]
# endregion recoveries


async def main() -> None:
    for title, model, desk in CASES:
        run = start_run("查上海天气")
        print(title)
        await run_agent(run, model, desk, Limits())
        print_history(run.messages, start=2)
        show_ledger(run)


if __name__ == "__main__":
    random.seed(1)
    asyncio.run(main())

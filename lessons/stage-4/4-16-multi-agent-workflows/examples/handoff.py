"""交接控制权：同一段对话换一个 Agent 接着答，历史留着。请求本机的模拟模型。"""

import asyncio
import uuid

import use_solution  # noqa: F401
from lesson_kit import start_mock_llm

from roles import (
    ChatMessage,
    Choice,
    JsonObject,
    Limits,
    Role,
    RoleDesk,
    RoleFailed,
    Run,
    Studio,
    Tool,
    call,
    print_history,
    run_agent,
    say,
)

MAX_HANDOFFS = 2

# region desks
OUT_OF_SCOPE = "不归你管的，用 transfer_to_front 交回前台。"
DESKS = {
    "front": "你是前台，只判断该找谁，不回答业务问题。",
    "expense": f"你是报销专员。{OUT_OF_SCOPE}",
    "hotel": f"你是酒店专员。{OUT_OF_SCOPE}",
}
# endregion desks


# region converse
async def converse(history: list[ChatMessage], now: str, studio: Studio) -> str:
    """答完一句用户的话，返回现在由谁负责。history 里没有系统提示。"""
    handoffs = 0

    def transfer(to: str) -> Tool:
        async def run() -> JsonObject:
            nonlocal now, handoffs
            if handoffs == MAX_HANDOFFS:
                raise ValueError("不能再转了，请直接回答，或者请用户联系人工")
            now, handoffs = to, handoffs + 1
            return {"now": to}

        return Tool(f"把对话交给 {to}。", {}, run)

    # 三个人的工具必须一样：历史里留着转交的调用，接手的人没有这个工具，请求就会被拒绝
    tools = {f"transfer_to_{name}": transfer(name) for name in DESKS}

    async def prepare(run: Run) -> list[ChatMessage]:
        """每次请求之前换上当前这个人的系统提示。"""
        return [{"role": "system", "content": DESKS[now]}, *run.messages]

    async def ask(messages: list[ChatMessage], max_output: int) -> Choice:
        return await studio.model_for(Role(now, DESKS[now], tools))(messages, max_output)

    role = Role(now, DESKS[now], tools)
    run = Run(uuid.uuid4().hex, history)
    desk, limits = RoleDesk(role), Limits(steps=MAX_HANDOFFS + 2)
    await run_agent(run, ask, desk, limits, definitions=role.definitions, prepare=prepare)
    if run.status != "completed":
        raise RoleFailed(f"{now} 没有答完，停在 {run.status}")
    return now


# endregion converse


# region cues
def front(messages: list[ChatMessage]) -> str:
    return call(("transfer_to_expense", {}))


def expense(messages: list[ChatMessage]) -> str:
    question = [m["content"] or "" for m in messages if m["role"] == "user"][-1]
    if "签证" not in question:
        return say("返程后十日内提交，附行程单。")
    if "不能再转" in (messages[-1]["content"] or ""):
        return say("签证我们都查不到，请联系行政部。")
    return call(("transfer_to_front", {}))


# endregion cues


async def main(base_url: str) -> None:
    studio = Studio(base_url, {"front": front, "expense": expense})
    history: list[ChatMessage] = []
    desk = "front"
    for question in ("报销有期限吗？", "要带什么？", "签证呢？"):
        start = len(history)
        history.append({"role": "user", "content": question})
        before = desk
        desk = await converse(history, desk, studio)
        print(f"开始时由 {before} 负责，结束时由 {desk} 负责")
        print_history(history, start=start)
    print(f"请求模型 {studio.meter.requests} 次")


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))

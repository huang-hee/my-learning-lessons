"""同时执行一批调用：一个慢、一个失败、一个要人确认。历史仍然合法。不请求模型。"""

import asyncio
import json
import time

import use_solution  # noqa: F401
from chat import ChatMessage
from history import find_problem, print_history
from tools import JsonObject, execute_tool, read_tool_calls, tool_error

NEEDS_APPROVAL = {"cancel_order"}
DELAYS = {"上海": 0.3, "北京": 0.1}


# region parallel
async def run_one(name: str, arguments: str) -> JsonObject:
    if name in NEEDS_APPROVAL:
        return tool_error("needs_approval", "取消订单要用户确认，这次没有执行。")
    await asyncio.sleep(DELAYS.get(json.loads(arguments).get("city"), 0))  # 代替网络上的等待
    return await asyncio.to_thread(execute_tool, name, arguments)


async def run_tools_together(assistant: ChatMessage) -> list[ChatMessage]:
    calls = read_tool_calls(assistant)
    results = await asyncio.gather(*(run_one(name, arguments) for _, name, arguments in calls))
    return [
        {
            "role": "tool",
            "tool_call_id": call_id,
            "content": json.dumps(result, ensure_ascii=False),
        }
        for (call_id, _, _), result in zip(calls, results, strict=True)
    ]


# endregion parallel


def call(call_id: str, name: str, **arguments: str) -> dict[str, object]:
    function = {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)}
    return {"id": call_id, "type": "function", "function": function}


if __name__ == "__main__":
    assistant: ChatMessage = {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            call("c1", "get_weather", city="上海"),
            call("c2", "get_weather", city="杭州"),
            call("c3", "cancel_order", order="A001"),
            call("c4", "get_weather", city="北京"),
        ],
    }
    started = time.perf_counter()
    messages = [assistant, *asyncio.run(run_tools_together(assistant))]
    seconds = time.perf_counter() - started
    print_history(messages)
    print(f"  检查历史：{find_problem(messages) or '合法'}")
    print(f"  同时执行用了约 {seconds:.1f} 秒，逐个执行至少要 0.4 秒")

"""在本机模拟一次模型请求，显示本地执行结果和准备回传的消息。"""

import importlib
import json
import logging
import os
import re
import sys
from http.client import HTTPConnection
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

type JsonObject = dict[str, object]

LESSON_DIR = Path(__file__).resolve().parent


def load_tools() -> ModuleType:
    target = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()
    sys.path.insert(0, str(target))
    try:
        return importlib.import_module("round_tools")
    finally:
        sys.path.remove(str(target))


def mock_port() -> int:
    base_url = os.environ.get("LLM_BASE_URL", "")
    match = re.fullmatch(r"http://127\.0\.0\.1:([0-9]{1,5})/v1", base_url)
    if os.environ.get("LESSON_MOCK_LLM") != "1" or match is None:
        raise SystemExit("本示例只连接课程命令启动的本地模拟模型。请运行 pnpm lesson demo 4.3。")
    return int(match[1])


def request_choice(request: JsonObject) -> JsonObject:
    connection = HTTPConnection("127.0.0.1", mock_port(), timeout=5)
    try:
        connection.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps(request, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if response.status != 200:
            raise SystemExit(f"本地模拟模型返回 HTTP {response.status}。")
        body = json.loads(response.read())
        choice: JsonObject = body["choices"][0]
        return choice
    finally:
        connection.close()


# region round
def one_round(tools: ModuleType) -> None:
    history: list[JsonObject] = [
        {"role": "user", "content": "[[scenario:weather-and-bill]] 查上海天气，并算 0.10 元 × 3。"},
    ]
    definitions = tools.tool_definitions()
    request: JsonObject = {
        "model": "mock",
        "stream": False,
        "messages": history,
    }
    if definitions:  # 没有工具时不带 tools 字段
        request["tools"] = definitions
    print("第 1 幕　发清单，收调用")
    print(f"请求公开的工具数：{len(definitions)}")
    choice = request_choice(request)
    assistant = choice["message"]
    if not definitions:
        print(f"清单是空的，模型只能回复文字：{assistant['content']}")
    for call_id, name, arguments in tools.read_tool_calls(assistant):
        print(f"模型请求 {call_id} {name} {arguments}")

    print("第 2 幕　应用执行并准备回传")
    followup = tools.build_followup(history, assistant, choice["finish_reason"])
    if followup[len(history) + 1 :]:
        for message in followup[len(history) + 1 :]:
            print(f"{message['role']} {message['tool_call_id']} {message['content']}")
    else:
        print("当前代码还没有生成工具消息。")
    print("本轮结束，已准备对话历史；模型请求共 1 次。")


# endregion round


# region failures
def local_failures(tools: ModuleType) -> None:
    print("第 3 幕　本地注入坏参数")
    cases = [
        ("损坏的 JSON", "get_weather", '{"city":'),
        ("布尔值充当数量", "calculate_bill", '{"unit_price":"0.10","quantity":true}'),
        ("未知城市", "get_weather", '{"city":"杭州"}'),
        ("未登记工具", "save_note", "{}"),
    ]
    for label, name, arguments in cases:
        result = tools.execute_tool(name, arguments)
        print(f"{label}：{json.dumps(result, ensure_ascii=False)}")

    logging.disable(logging.CRITICAL)  # 异常详情本来写进日志，演示里不打印
    with patch.object(tools, "look_up_weather", side_effect=ConnectionError("10.0.0.8 连不上")):
        result = tools.execute_tool("get_weather", '{"city":"上海"}')
    print(f"天气服务断线：{json.dumps(result, ensure_ascii=False)}")


# endregion failures


if __name__ == "__main__":
    tools = load_tools()
    one_round(tools)
    local_failures(tools)

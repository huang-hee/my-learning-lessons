"""历史不配对时，请求在模型回答之前就被拒绝。请求本机的模拟模型。"""

import json
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

import use_solution  # noqa: F401
from agent import run_tools
from chat import ChatMessage, chat_model
from history import find_problem
from lesson_kit import start_mock_llm
from tools import tool_definitions

PROMPT = "查上海天气，再算账。[[scenario:weather-and-bill]]"


def send(base_url: str, messages: list[ChatMessage], *, rejected: bool) -> str:
    # 这个请求头只有模拟模型认识：声明这次就是要看它被拒绝，没被拒绝反而算出错
    headers = {"Content-Type": "application/json"}
    if rejected:
        headers["X-Mock-Expect"] = "rejected"
    body = {"model": "mock", "messages": messages, "tools": tool_definitions()}
    request = Request(f"{base_url}/chat/completions", json.dumps(body).encode(), headers)
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=10) as response:
            return f"HTTP 200，{json.load(response)['choices'][0]['message']['content']}"
    except HTTPError as error:
        return f"HTTP {error.code}，出错的位置 {json.load(error)['error']['param']}"


# region broken
def main(base_url: str) -> None:
    question: ChatMessage = {"role": "user", "content": PROMPT}
    assistant = chat_model(base_url)([question])["message"]
    weather, bill = run_tools(assistant)

    histories: list[tuple[str, list[ChatMessage]]] = [
        ("两条结果都在", [question, assistant, weather, bill]),
        ("两条结果都没带", [question, assistant]),
        ("只带了天气", [question, assistant, weather]),
        ("只带结果，没带调用", [question, weather, bill]),
        ("结果前面插了一句话", [question, assistant, question, weather, bill]),
    ]
    for title, messages in histories:
        problem = find_problem(messages)
        print(title)
        print(f"  发送之前自己检查：{problem or '合法'}")
        print(f"  发给模型服务：{send(base_url, messages, rejected=problem is not None)}")


# endregion broken


if __name__ == "__main__":
    with start_mock_llm() as mock:
        main(mock.base_url)

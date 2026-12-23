"""消息历史或工具名不合要求时，请求在模型回答之前就被拒绝。请求本机的模拟模型。"""

import json
from typing import Any
from urllib.error import HTTPError

from chat_http import ask
from lesson_kit import start_mock_llm
from use_solution import round_tools

QUESTION = {"role": "user", "content": "[[scenario:weather-and-bill]] 查天气，再算账。"}


def show(base_url: str, title: str, body: dict[str, Any], *, rejected: bool) -> None:
    # 这个请求头只有模拟模型认识：声明这次就是要看它被拒绝，没被拒绝反而算出错
    headers = {"X-Mock-Expect": "rejected"} if rejected else {}
    try:
        choice = ask(base_url, {"model": "mock", **body}, extra_headers=headers)
    except HTTPError as error:
        print(f"{title}：HTTP {error.code}，出错的位置 {json.load(error)['error']['param']}")
    else:
        print(f"{title}：HTTP 200，{choice['message']['content']}")


# region rejected
def main(base_url: str) -> None:
    tools = round_tools.tool_definitions()
    choice = ask(base_url, {"model": "mock", "messages": [QUESTION], "tools": tools})
    followup = round_tools.build_followup([QUESTION], choice["message"], choice["finish_reason"])

    dotted = {"type": "function", "function": {"name": "weather.query"}}
    show(base_url, "两条结果都在", {"messages": followup, "tools": tools}, rejected=False)
    show(base_url, "少了一条结果", {"messages": followup[:-1], "tools": tools}, rejected=True)
    show(
        base_url,
        "结果前面插了一句话",
        {"messages": [*followup[:2], QUESTION, *followup[2:]], "tools": tools},
        rejected=True,
    )
    show(base_url, "工具名带点号", {"messages": [QUESTION], "tools": [dotted]}, rejected=True)


# endregion rejected


if __name__ == "__main__":
    with start_mock_llm() as mock:
        main(mock.base_url)

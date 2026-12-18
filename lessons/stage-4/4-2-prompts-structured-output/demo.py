"""4.2 终端演示：仓库模拟模型展示 HTTP 行为，脚本替身注入固定的模型输出。"""

import importlib
import json
import os
import sys
from pathlib import Path
from types import ModuleType
from typing import Any
from urllib.request import ProxyHandler, Request, build_opener

from lesson_kit import call_within, start_mock_llm

LESSON_DIR = Path(__file__).resolve().parent
TICKET = "更换了手机号，验证码收不到，无法登录。"
GOOD = '{"category":"access","evidence":"验证码收不到"}'
BAD = '{"category":"password","evidence":"验证码收不到"}'


def load_router() -> ModuleType:
    target = str(Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve())
    sys.path.insert(0, target)
    try:
        return importlib.import_module("ticket_router")
    finally:
        sys.path.remove(target)


# region mock-http
def show_mock_http(router: ModuleType) -> None:
    print("① 仓库模拟模型 · HTTP 200 和 Schema 合规是两件事")
    response_format = router.build_response_format()
    body = {
        "model": "mock",
        "messages": router.build_messages(TICKET),
        "response_format": response_format,
    }
    with start_mock_llm() as mock:
        request = Request(
            f"{mock.base_url}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        opener = build_opener(ProxyHandler({}))
        with opener.open(request, timeout=3) as response:
            result = json.load(response)
            print(f"  HTTP {response.status}，response_format.type = {response_format['type']}")
    print(f"  回复文本：{result['choices'][0]['message']['content']}")


# endregion mock-http


# region layers
def show_validation(router: ModuleType) -> None:
    print("② 脚本样本 · 从 JSON 文本到可用的路由对象")
    for raw in (
        '{"category":"access",',
        BAD,
        '{"category":"access","evidence":"密码已过期"}',
        GOOD,
        '{"category":"billing","evidence":"无法登录"}',
    ):
        try:
            route = router.parse_route(raw, TICKET)
        except router.OutputError as error:
            print(f"  {raw} → {error}")
        else:
            print(f"  {raw} → 通过，分类 {route.category}")


# endregion layers


# region repair
def show_repair(router: ModuleType, *, succeeds: bool) -> None:
    label = "③ 脚本替身 · 一次反馈后通过" if succeeds else "④ 脚本替身 · 两次都失败则停下"
    print(label)
    replies = iter((BAD, GOOD if succeeds else '{"category":"access","evidence":"密码已过期"}'))
    requests = 0

    def send(request: dict[str, Any]) -> str:
        nonlocal requests
        requests += 1
        reply = next(replies, "脚本没有更多回复")
        print(f"  请求 {requests} 的末尾消息：{request['messages'][-1]['content']}")
        print(f"  脚本回复：{reply}")
        return reply

    try:
        route = call_within(lambda: router.classify(TICKET, send), seconds=2)
    except (router.OutputError, router.ClassificationFailed) as error:
        print(f"  本次未产出分类：{error}")
    else:
        print(f"  路由到 {route.category}，证据「{route.evidence}」")
    print(f"  共请求 {requests} 次")


# endregion repair


if __name__ == "__main__":
    router = load_router()
    show_mock_http(router)
    show_validation(router)
    show_repair(router, succeeds=True)
    show_repair(router, succeeds=False)

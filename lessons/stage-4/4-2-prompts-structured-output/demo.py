"""4.2 终端演示：模拟模型按场景给出坏回复，看 route_ticket 怎样处理。"""

import importlib
import json
import logging
import os
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any
from urllib.error import HTTPError

from lesson_kit import call_within, start_mock_llm

LESSON_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(LESSON_DIR / "examples"))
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


# region mock-send
def structured(raw: str, **options: Any) -> str:
    """让模拟模型输出这段 JSON。flaw 说明它坏在哪里，写错了会被模拟模型拒绝。"""
    parameters = {"value": json.loads(raw), **options}
    return f"[[scenario:structured-output]] {json.dumps(parameters, ensure_ascii=False)}"


def mock_send(base_url: str, router: ModuleType, *scenarios: str) -> Callable[..., Any]:
    """真正发请求。每次在最后一条消息后面加上场景标记，指定模拟模型这次怎样回复。"""
    from chat_http import make_send

    http_send = make_send(base_url, router.ModelReply)
    script = iter(scenarios)

    def send(request: dict[str, Any]) -> Any:
        *earlier, last = request["messages"]
        marked = {**last, "content": f"{last['content']}\n{next(script, structured(GOOD))}"}
        return http_send({**request, "messages": [*earlier, marked]})

    return send


# endregion mock-send


# region mock-http
def show_mock_http(router: ModuleType, base_url: str) -> None:
    print("① 不遵守严格模式的兼容服务 · HTTP 200，category 却不在三个值里")
    request = {
        "model": "mock",
        "messages": router.build_messages(TICKET),
        "response_format": router.build_response_format(),
    }
    print(f"  response_format.type = {request['response_format']['type']}")
    print(f"  {mock_send(base_url, router, IGNORES_SCHEMA)(request)}")


# endregion mock-http


# region layers
def show_validation(router: ModuleType) -> None:
    print("② 准备好的回复 · 从 JSON 文本到可用的分类")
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
def show_repair(router: ModuleType, base_url: str, title: str, *scenarios: str) -> None:
    print(title)
    http_send = mock_send(base_url, router, *scenarios)
    requests = 0

    def send(request: dict[str, Any]) -> Any:
        nonlocal requests
        requests += 1
        print(f"  请求 {requests} 的末尾消息：{request['messages'][-1]['content']}")
        reply = http_send(request)
        print(f"  收到：{reply.refusal or reply.text}（finish_reason={reply.finish_reason}）")
        return reply

    try:
        outcome = call_within(lambda: router.route_ticket(TICKET, send), seconds=10)
    except (router.OutputError, router.ClassificationFailed) as error:
        print(f"  异常传到了页面这一层：{error}")
    else:
        print(f"  进入 {outcome.queue} 队列，页面提示「{outcome.notice}」")
    print(f"  共请求 {requests} 次")


# endregion repair


IGNORES_SCHEMA = structured(BAD, flaw="schema", ignoresStrict=True)
MADE_UP = structured('{"category":"access","evidence":"密码已过期"}')
TRUNCATED = structured(GOOD, flaw="truncated")
REFUSED = "[[scenario:refusal]]"


def main() -> None:
    router = load_router()
    logging.disable(logging.CRITICAL)  # 失败原因本来写进日志，演示里不打印
    with start_mock_llm() as mock:
        url = mock.base_url
        show_mock_http(router, url)
        show_validation(router)
        show_repair(router, url, "③ 不符合 Schema · 带着原因改一次后通过", IGNORES_SCHEMA)
        show_repair(router, url, "④ 两次都不合规，转人工", IGNORES_SCHEMA, MADE_UP)
        show_repair(router, url, "⑤ 回复被截断", TRUNCATED)
        show_repair(router, url, "⑥ 模型拒绝", REFUSED)


if __name__ == "__main__":
    try:
        main()
    except HTTPError as error:
        sys.exit(f"模拟模型返回 HTTP {error.code}，先用 pnpm lesson test 4.2 检查请求。")

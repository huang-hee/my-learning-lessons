"""流式的 Model：边收边显示，流正常结束之后才交出一条完整的回复。请求本机的模拟模型。"""

import json
from collections.abc import Callable
from http.client import HTTPException
from typing import Any, cast
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

import use_solution  # noqa: F401
from agent import run_agent
from chat import ChatMessage, Choice, Model, ModelError, explain_http_error
from lesson_kit import start_mock_llm
from tools import tool_definitions


# region collect
def merge_delta(message: dict[str, Any], delta: dict[str, Any]) -> None:
    """把一个分片并进 message。文字接在后面，调用按 index 拼。"""
    if delta.get("content"):
        message["content"] = (message["content"] or "") + delta["content"]
    for piece in delta.get("tool_calls") or []:
        calls = message.setdefault("tool_calls", [])
        while len(calls) <= piece["index"]:
            calls.append({"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
        call, function = calls[piece["index"]], piece.get("function") or {}
        call["id"] = piece.get("id") or call["id"]
        call["function"]["name"] = function.get("name") or call["function"]["name"]
        call["function"]["arguments"] += function.get("arguments") or ""


# endregion collect


# region stream-model
def stream_model(base_url: str, on_text: Callable[[str], None]) -> Model:
    def ask(messages: list[ChatMessage]) -> Choice:
        body = {
            "model": "mock",
            "messages": messages,
            "tools": tool_definitions(),
            "stream": True,
        }
        request = Request(
            f"{base_url}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        message: dict[str, Any] = {"role": "assistant", "content": None}
        reason = None
        try:
            with build_opener(ProxyHandler({})).open(request, timeout=30) as response:
                for line in response:
                    data = line.decode("utf-8").removeprefix("data:").strip()
                    if not data.startswith("{"):
                        continue  # 空行，或者结尾的 [DONE]
                    choice = json.loads(data)["choices"][0]
                    merge_delta(message, choice["delta"])
                    if text := choice["delta"].get("content"):
                        on_text(text)
                    reason = choice.get("finish_reason") or reason
        except HTTPError as error:
            raise explain_http_error(error) from error
        except (OSError, HTTPException) as error:
            raise ModelError("llm_stream_interrupted", "回复传到一半断开了") from error
        if reason is None:
            raise ModelError("llm_stream_interrupted", "流结束了，却没有收到 finish_reason")
        return cast(Choice, {"message": message, "finish_reason": reason})

    return ask


# endregion stream-model


def show(text: str) -> None:
    print(f"[{text}]", end="", flush=True)


if __name__ == "__main__":
    with start_mock_llm() as mock:
        for scenario in ("weather-budget", "stream-cut"):
            print(f"场景 {scenario}，收到的文字：", end="")
            result = run_agent(f"请回答 [[scenario:{scenario}]]", stream_model(mock.base_url, show))
            code = result.error.code if result.error else None
            print(f"\n  status={result.status} error={code} answer={result.answer}")
            print(f"  历史有 {len(result.messages)} 条，最后一条是 {result.messages[-1]['role']}")

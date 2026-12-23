"""用标准库发一次非流式 Chat Completions 请求，把响应变成 ModelReply。"""

import json
from collections.abc import Callable
from typing import Any
from urllib.request import ProxyHandler, Request, build_opener


# region to-reply
def to_reply(body: dict[str, Any], model_reply: type) -> Any:
    choice = body["choices"][0]
    message = choice["message"]
    return model_reply(
        text=message.get("content"),
        finish_reason=choice["finish_reason"],
        refusal=message.get("refusal"),
    )


# endregion to-reply


# region send
def make_send(
    base_url: str,
    model_reply: type,
    *,
    model: str = "mock",
    api_key: str | None = None,
    max_output: int = 1000,
    use_proxy: bool = False,
) -> Callable[[dict[str, Any]], Any]:
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    # 连本机的模拟模型时不走系统代理
    opener = build_opener() if use_proxy else build_opener(ProxyHandler({}))

    def send(request: dict[str, Any]) -> Any:
        body = {**request, "model": model, "max_completion_tokens": max_output}
        http = Request(
            f"{base_url.rstrip('/')}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers=headers,
        )
        with opener.open(http, timeout=60) as response:
            return to_reply(json.load(response), model_reply)

    return send


# endregion send

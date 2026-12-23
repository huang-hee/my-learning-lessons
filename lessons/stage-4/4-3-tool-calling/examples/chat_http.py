"""用标准库发一次非流式 Chat Completions 请求，返回 choices[0]。"""

import json
from typing import Any
from urllib.request import ProxyHandler, Request, build_opener


def ask(
    base_url: str,
    body: dict[str, Any],
    *,
    api_key: str | None = None,
    use_proxy: bool = False,
    extra_headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    headers = {"Content-Type": "application/json", **(extra_headers or {})}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    # 连本机的模拟模型时不走系统代理
    opener = build_opener() if use_proxy else build_opener(ProxyHandler({}))
    request = Request(
        f"{base_url.rstrip('/')}/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers=headers,
    )
    with opener.open(request, timeout=60) as response:
        choice: dict[str, Any] = json.load(response)["choices"][0]
        return choice

from collections.abc import Callable

import policy
from transport import JsonObject, ProtocolError, object_params, run

PREFIX = "io.modelcontextprotocol/"
VERSIONS = ["2026-07-28"]
REQUIRED: dict[str, type] = {"protocolVersion": str, "clientCapabilities": dict}


def text(body: str, **extra: object) -> JsonObject:
    return {"content": [{"type": "text", "text": body}], **extra}


def discover(_: JsonObject) -> JsonObject:
    capabilities = {name: {"listChanged": False} for name in ("tools", "resources", "prompts")}
    return {"supportedVersions": VERSIONS, "capabilities": capabilities}


def call_tool(params: JsonObject) -> JsonObject:
    if params.get("name") != "daily_allowance":
        raise ProtocolError(-32602, f"未知工具 {params.get('name')}")
    match object_params(params.get("arguments", {})):
        case {"city": str(city), **rest} if city and not rest:
            if city in policy.ALLOWANCE:
                return text(f"{city}：每天 {policy.ALLOWANCE[city]} 元", isError=False)
            return text(f"没有{city}的标准", isError=True)
        case _:
            return text("city 必填，只收一个非空字符串", isError=True)


def read_resource(params: JsonObject) -> JsonObject:
    known = {policy.RESOURCE_URI: policy.POLICY_TEXT}
    uri = params.get("uri")
    if not isinstance(uri, str) or uri not in known:
        raise ProtocolError(-32602, "找不到资源")
    return {"contents": [{"uri": uri, "mimeType": "text/plain", "text": known[uri]}]}


def get_prompt(params: JsonObject) -> JsonObject:
    match params:
        case {"name": "check_claim", "arguments": {"city": str(city)}} if city:
            body = {"type": "text", "text": f"检查{city}的差旅报销是否合规。"}
            return {"messages": [{"role": "user", "content": body}]}
        case _:
            raise ProtocolError(-32602, "模板名或参数不对")


METHODS: dict[str, tuple[Callable[[JsonObject], JsonObject], bool]] = {
    "server/discover": (discover, True),
    "tools/list": (lambda _: {"tools": [policy.TOOL]}, True),
    "tools/call": (call_tool, False),
    "resources/list": (lambda _: {"resources": [policy.RESOURCE]}, True),
    "resources/read": (read_resource, True),
    "prompts/list": (lambda _: {"prompts": [policy.PROMPT]}, True),
    "prompts/get": (get_prompt, False),
}


def handle(method: str, params: JsonObject) -> JsonObject:
    meta = object_params(params.get("_meta"))
    for name, kind in REQUIRED.items():
        if not isinstance(meta.get(PREFIX + name), kind):
            raise ProtocolError(-32602, f"_meta 的 {name} 缺失或类型不对")
    if (requested := meta[PREFIX + "protocolVersion"]) not in VERSIONS:
        raise ProtocolError(-32022, "换个版本", {"supported": VERSIONS, "requested": requested})
    if method not in METHODS:
        raise ProtocolError(-32601, method)
    run_method, cacheable = METHODS[method]
    hint: JsonObject = {"ttlMs": 5000, "cacheScope": "private"} if cacheable else {}
    identity = {PREFIX + "serverInfo": {"name": "policy", "version": "2"}}
    return {**run_method(params), **hint, "resultType": "complete", "_meta": identity}


if __name__ == "__main__":
    run(handle)

# region imports
from policy import ALLOWANCE, POLICY_TEXT, PROMPT, RESOURCE, RESOURCE_MIME, RESOURCE_URI, TOOL
from transport import JsonObject, ProtocolError, object_params, run

# endregion imports

PROTOCOL_VERSION = "2026-07-28"
SERVER_INFO: JsonObject = {"name": "travel-policy", "version": "1.0.0"}

# region keys
META_VERSION = "io.modelcontextprotocol/protocolVersion"
META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities"
META_SERVER_INFO = "io.modelcontextprotocol/serverInfo"
CACHEABLE = {
    "server/discover",
    "tools/list",
    "resources/list",
    "resources/read",
    "prompts/list",
}
# endregion keys


# region handle
def handle(method: str, params: JsonObject) -> JsonObject:
    check_meta(params)
    return finish(method, dispatch(method, params))


# endregion handle


# region check_meta
def check_meta(params: JsonObject) -> None:
    meta = params.get("_meta")
    if not isinstance(meta, dict):
        raise ProtocolError(-32602, "params._meta 要带上协议版本和客户端能力")
    version = meta.get(META_VERSION)
    if not isinstance(version, str):
        raise ProtocolError(-32602, f"_meta 里缺少 {META_VERSION}")
    if not isinstance(meta.get(META_CAPABILITIES), dict):
        raise ProtocolError(-32602, f"_meta 里缺少 {META_CAPABILITIES}")
    if version != PROTOCOL_VERSION:
        choices = {"supported": [PROTOCOL_VERSION], "requested": version}
        raise ProtocolError(-32022, "不支持这个协议版本", choices)


# endregion check_meta


# region finish
def finish(method: str, result: JsonObject) -> JsonObject:
    done: JsonObject = {
        "resultType": "complete",
        **result,
        "_meta": {META_SERVER_INFO: SERVER_INFO},
    }
    if method in CACHEABLE:
        done |= {"ttlMs": 60_000, "cacheScope": "public"}
    return done


# endregion finish


# region discover
def discover() -> JsonObject:
    return {
        "supportedVersions": [PROTOCOL_VERSION],
        "capabilities": {"tools": {}, "resources": {}, "prompts": {}},
    }


# endregion discover


# region dispatch
def dispatch(method: str, params: JsonObject) -> JsonObject:
    if method == "server/discover":
        return discover()
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        return call_tool(params)
    if method == "resources/list":
        return {"resources": [RESOURCE]}
    if method == "resources/read":
        return read_resource(params)
    if method == "prompts/list":
        return {"prompts": [PROMPT]}
    if method == "prompts/get":
        return get_prompt(params)
    raise ProtocolError(-32601, f"未知方法：{method}")


# endregion dispatch


# region call_tool
def tool_failure(text: str) -> JsonObject:
    return {"isError": True, "content": [{"type": "text", "text": text}]}


def call_tool(params: JsonObject) -> JsonObject:
    if params.get("name") != TOOL["name"]:
        raise ProtocolError(-32602, "没有这个工具")
    arguments = object_params(params.get("arguments", {}))
    city = arguments.get("city")
    if not isinstance(city, str) or not city or arguments.keys() != {"city"}:
        return tool_failure("参数需要一个非空的 city 字符串，不接受其他参数")
    amount = ALLOWANCE.get(city)
    if amount is None:
        return tool_failure(f"演示政策没有收录{city}")
    return {"content": [{"type": "text", "text": f"{city}的差旅日补贴是 {amount} 元"}]}


# endregion call_tool


# region read_resource
def read_resource(params: JsonObject) -> JsonObject:
    uri = params.get("uri")
    if uri != RESOURCE_URI:
        raise ProtocolError(-32602, "没有这个资源", {"uri": uri})
    return {"contents": [{"uri": uri, "mimeType": RESOURCE_MIME, "text": POLICY_TEXT}]}


# endregion read_resource


# region get_prompt
def get_prompt(params: JsonObject) -> JsonObject:
    if params.get("name") != PROMPT["name"]:
        raise ProtocolError(-32602, "没有这个提示词模板")
    city = object_params(params.get("arguments", {})).get("city")
    if not isinstance(city, str) or not city:
        raise ProtocolError(-32602, "需要填入出差城市")
    text = f"请按国内差旅政策审核{city}的报销材料。"
    return {"messages": [{"role": "user", "content": {"type": "text", "text": text}}]}


# endregion get_prompt


if __name__ == "__main__":
    run(handle)

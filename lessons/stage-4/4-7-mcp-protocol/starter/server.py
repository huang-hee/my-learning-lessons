from transport import JsonObject, ProtocolError, run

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


# region todo
def check_meta(params: JsonObject) -> None:
    """第 1 步：缺版本或客户端能力报 -32602，版本不支持报 -32022。"""


def finish(method: str, result: JsonObject) -> JsonObject:
    """第 1 步：补上每个结果都要带的字段。"""
    return result


def discover() -> JsonObject:
    """第 1 步：支持的版本和能力。每加一种能力，回来声明一次。"""
    return {}


def dispatch(method: str, params: JsonObject) -> JsonObject:
    """第 2、3 步：在这里加工具、资源和提示词的分支。"""
    if method == "server/discover":
        return discover()
    raise ProtocolError(-32601, f"未知方法：{method}")


# endregion todo


if __name__ == "__main__":
    run(handle)

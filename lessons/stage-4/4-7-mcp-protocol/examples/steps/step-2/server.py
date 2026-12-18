# region tool_imports
from policy import ALLOWANCE, TOOL
from transport import JsonObject, ProtocolError, object_params, run

# endregion tool_imports

PROTOCOL_VERSION = "2025-11-25"
SERVER_INFO = {"name": "travel-policy", "version": "1.0.0"}


class Session:
    # region handshake
    def __init__(self) -> None:
        self.phase = "new"

    def capabilities(self) -> JsonObject:
        return {"tools": {}}

    def handle(self, method: str, params: JsonObject, is_notification: bool) -> JsonObject | None:
        if is_notification:
            if method == "notifications/initialized" and self.phase == "awaiting_ready":
                self.phase = "ready"
            return None
        if method == "ping":
            return {}
        if method == "initialize":
            if self.phase != "new":
                raise ProtocolError(-32600, "连接已经初始化")
            if (
                not isinstance(params.get("protocolVersion"), str)
                or not isinstance(params.get("capabilities"), dict)
                or not isinstance(params.get("clientInfo"), dict)
            ):
                raise ProtocolError(-32602, "初始化需要版本、客户端能力和客户端信息")
            self.phase = "awaiting_ready"
            return {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": self.capabilities(),
                "serverInfo": SERVER_INFO,
            }
        if self.phase != "ready":
            raise ProtocolError(-32600, "等待客户端完成初始化")
        return self.handle_operation(method, params)

    # endregion handshake

    # region tool_routes
    def handle_operation(self, method: str, params: JsonObject) -> JsonObject:
        if method == "tools/list":
            return {"tools": [TOOL]}
        if method == "tools/call":
            return self.call_tool(params)
        raise ProtocolError(-32601, f"未知方法：{method}")

    # endregion tool_routes

    # region call_tool
    def call_tool(self, params: JsonObject) -> JsonObject:
        if params.get("name") != TOOL["name"]:
            raise ProtocolError(-32602, "没有这个工具")
        arguments = object_params(params.get("arguments", {}))
        city = arguments.get("city")
        if not isinstance(city, str) or not city or arguments.keys() != {"city"}:
            return {
                "isError": True,
                "content": [{"type": "text", "text": "参数需要一个非空的 city 字符串"}],
            }

        amount = ALLOWANCE.get(city)
        if amount is None:
            return {
                "isError": True,
                "content": [{"type": "text", "text": f"演示政策没有收录{city}"}],
            }
        return {"content": [{"type": "text", "text": f"{city}的差旅日补贴是 {amount} 元"}]}

    # endregion call_tool


if __name__ == "__main__":
    run(Session().handle)

from transport import JsonObject, ProtocolError, run

PROTOCOL_VERSION = "2025-11-25"
SERVER_INFO = {"name": "travel-policy", "version": "1.0.0"}


class Session:
    # region handshake
    def __init__(self) -> None:
        self.phase = "new"

    def capabilities(self) -> JsonObject:
        return {}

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

    def handle_operation(self, method: str, params: JsonObject) -> JsonObject:
        raise ProtocolError(-32601, f"未知方法：{method}")


if __name__ == "__main__":
    run(Session().handle)

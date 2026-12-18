from transport import JsonObject, ProtocolError, run

PROTOCOL_VERSION = "2025-11-25"
SERVER_INFO = {"name": "travel-policy", "version": "1.0.0"}


class Session:
    def __init__(self) -> None:
        self.phase = "new"

    def capabilities(self) -> JsonObject:
        return {}

    def handle(self, method: str, params: JsonObject, is_notification: bool) -> JsonObject | None:
        if is_notification:
            return None
        if method == "ping":
            return {}
        return self.handle_operation(method, params)

    def handle_operation(self, method: str, params: JsonObject) -> JsonObject:
        raise ProtocolError(-32601, f"未知方法：{method}")


if __name__ == "__main__":
    run(Session().handle)

"""按 2025-11-25 写的小服务，用来对照：先握手，握手的结果记在这个进程里。"""

import use_solution  # noqa: F401
from policy import TOOL
from server import call_tool
from transport import JsonObject, ProtocolError, run


# region legacy
class Session:
    def __init__(self) -> None:
        self.initialized = False

    def handle(self, method: str, params: JsonObject) -> JsonObject:
        if method == "initialize":
            self.initialized = True
            return {
                "protocolVersion": "2025-11-25",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "legacy-policy", "version": "1.0.0"},
            }
        if not self.initialized:
            raise ProtocolError(-32602, "还没有初始化")
        if method == "tools/list":
            return {"tools": [TOOL]}
        if method == "tools/call":
            return call_tool(params)
        raise ProtocolError(-32601, f"未知方法：{method}")


# endregion legacy


if __name__ == "__main__":
    run(Session().handle)

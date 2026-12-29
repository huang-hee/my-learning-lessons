"""同一个 handle 换成 HTTP 传输：一次 POST 装一条请求，应答是这次响应的正文。"""

import json
import sys
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import use_solution  # noqa: F401
from policy import RESOURCE_URI
from probe import envelope
from server import META_VERSION, handle
from transport import JsonObject, answer

ALLOWED_ORIGINS = {"http://127.0.0.1:5173"}
# Mcp-Name 对应正文里的哪个参数
NAMED_BY = {"tools/call": "name", "prompts/get": "name", "resources/read": "uri"}
STATUS = {-32020: 400, -32022: 400, -32601: 404}


# region server
def header_problem(headers: dict[str, str], message: JsonObject) -> str | None:
    params = message.get("params")
    assert isinstance(params, dict)
    expected = {
        "mcp-protocol-version": params["_meta"][META_VERSION],
        "mcp-method": message["method"],
    }
    if field := NAMED_BY.get(message["method"]):
        expected["mcp-name"] = params[field]
    return next((name for name, value in expected.items() if headers.get(name) != value), None)


class McpEndpoint(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        headers = {name.lower(): value for name, value in self.headers.items()}
        if headers.get("origin", "http://127.0.0.1:5173") not in ALLOWED_ORIGINS:
            return self.reply(403, {"message": "不接受这个来源的网页"})
        body = self.rfile.read(int(headers["content-length"]))
        message = json.loads(body)
        if name := header_problem(headers, message):
            error = {"code": -32020, "message": f"{name} 和正文不一致"}
            return self.reply(400, {"jsonrpc": "2.0", "id": message["id"], "error": error})
        result = answer(handle, body, sys.stderr) or {}
        failure = result.get("error")
        code = failure["code"] if isinstance(failure, dict) else None
        return self.reply(STATUS.get(code, 200), result)

    # endregion server

    def reply(self, status: int, body: object) -> None:
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        pass


# region client
def post(port: int, title: str, method: str = "tools/call", **changed: str) -> None:
    params = {"name": "daily_allowance", "arguments": {"city": "杭州"}}
    if method == "resources/read":
        params = {"uri": RESOURCE_URI}
    params["_meta"] = envelope()
    message = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        "Mcp-Name": "daily_allowance",
        **{name.replace("_", "-"): value for name, value in changed.items()},
    }
    connection = HTTPConnection("127.0.0.1", port, timeout=10)
    connection.request("POST", "/mcp", json.dumps(message), headers)
    response = connection.getresponse()
    body = json.loads(response.read())
    connection.close()
    print(f"{title}：HTTP {response.status}")
    print(f"  {json.dumps(body.get('result', body.get('error', body)), ensure_ascii=False)}")


# endregion client


def main() -> None:
    server = HTTPServer(("127.0.0.1", 0), McpEndpoint)
    port = server.server_port
    Thread(target=server.serve_forever, daemon=True).start()
    post(port, "正常调用")
    post(port, "头里写的是另一个工具", Mcp_Name="delete_everything")
    post(port, "读规则，头里写的是另一份", method="resources/read", Mcp_Name="policy://public")
    post(port, "没有这个方法", method="tools/remove")
    post(port, "从别的网站发来", Origin="https://evil.example")
    server.shutdown()
    server.server_close()


if __name__ == "__main__":
    main()

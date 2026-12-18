"""在同一回环端口对比已绑定和已监听。"""

from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
import socket
from threading import Thread


class PolicyHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"policy demo")

    def log_message(self, *_args):
        pass


# region connection
with HTTPServer(("127.0.0.1", 0), PolicyHandler, bind_and_activate=False) as server:
    server.server_bind()
    port = server.server_address[1]
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            raise RuntimeError("未监听时不应建立连接")
    except (ConnectionRefusedError, TimeoutError):
        print("未监听：未建立连接")

    server.server_activate()
    worker = Thread(target=server.handle_request, daemon=True)
    server.timeout = 5
    worker.start()
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/")
        response = connection.getresponse()
        print("已监听：", response.status, response.read().decode())
    finally:
        connection.close()
        worker.join()
# endregion connection

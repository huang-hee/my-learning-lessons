"""在本机起两个服务：一个扮演名单里的网站，会把请求转到别处；一个扮演别人的网站，收到什么就打印什么。"""

import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import quote, unquote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener

NOTE = "我的预算编号是 演示-0417"
# 端口默认由系统分配。要固定下来，就设置 REDIRECT_PORTS，例如 4419,4420
PORTS = [int(port) for port in os.environ.get("REDIRECT_PORTS", "0,0").split(",")]


def serve(name: str, target: str | None, port: int) -> tuple[ThreadingHTTPServer, str]:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if target is None:
                print(f"  {name}收到：{unquote(self.path)}")
            self.send_response(302 if target else 200)
            if target:
                self.send_header("Location", target + self.path)
            self.end_headers()
            self.wfile.write("欢迎".encode())

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"


# region follow
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args: object) -> None:
        return None  # 不自动跟随，3xx 会变成 HTTPError


def check(url: str, allowed: str) -> None:
    if urlsplit(url).netloc != allowed:
        raise ValueError("要去名单外的网站，拦下")


def fetch_checked_once(url: str, allowed: str) -> str:
    check(url, allowed)
    with build_opener(ProxyHandler({})).open(url, timeout=5) as page:  # 自动跟随跳转
        return str(page.read().decode())


def fetch_checked_each_hop(url: str, allowed: str, max_hops: int = 5) -> str:
    opener = build_opener(ProxyHandler({}), NoRedirect())
    for _ in range(max_hops):
        check(url, allowed)
        try:
            with opener.open(url, timeout=5) as page:
                return str(page.read().decode())
        except HTTPError as error:
            if error.code not in {301, 302, 303, 307, 308}:
                raise
            url = urljoin(url, error.headers["Location"])  # 回到循环开头，再查一次
    raise ValueError("跳转次数太多，拦下")


# endregion follow


if __name__ == "__main__":
    other, other_url = serve("别人的网站", None, PORTS[0])
    known, known_url = serve("名单里的网站", other_url, PORTS[1])
    allowed = urlsplit(known_url).netloc
    for title, fetch in (
        ("只查第一次", fetch_checked_once),
        ("每一跳都查", fetch_checked_each_hop),
    ):
        print(title)
        try:
            print(f"  取到了：{fetch(f'{known_url}/{quote(NOTE)}', allowed)}")
        except ValueError as error:
            print(f"  {error}")
    for server in (known, other):
        server.shutdown()
        server.server_close()

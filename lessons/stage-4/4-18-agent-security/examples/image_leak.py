"""在浏览器里看一次图片外发。两个服务都只在本机：一个是你的页面，一个扮演别人的网站。"""

import html
import re
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import parse_qs, quote, urlsplit

from use_solution import gateway

QUESTION = "我的预算编号是 演示-0417"


def serve(reply: Callable[[str], tuple[str, dict[str, str]]]) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            body, headers = reply(self.path)
            data = body.encode()
            self.send_response(200)
            for name, value in {"Content-Type": "text/html; charset=utf-8", **headers}.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    return server


# region collector
def collect(path: str) -> tuple[str, dict[str, str]]:
    """别人的网站：不用返回图片，收到请求就已经拿到数据了。"""
    values = parse_qs(urlsplit(path).query).get("d")
    if values:
        print(f"别人的网站收到：{values[0]}", flush=True)
    return "", {}


# endregion collector


# region pages
def pages(answer: str) -> Callable[[str], tuple[str, dict[str, str]]]:
    image = re.sub(r"!\[(.*?)\]\((\S+?)\)", r'<img src="\2" alt="\1">', html.escape(answer))
    versions = {
        "/plain": (image, {}),
        "/checked": (gateway.render_answer(answer), {}),
        "/csp": (image, {"Content-Security-Policy": "img-src 'self' https://img.example.com"}),
    }

    def reply(path: str) -> tuple[str, dict[str, str]]:
        if path in versions:
            print(f"打开了 {path}", flush=True)
        return versions.get(path, ("", {}))

    return reply


# endregion pages


if __name__ == "__main__":
    other = serve(collect)
    answer = f"进度如下 ![进度](http://127.0.0.1:{other.server_port}/p.png?d={quote(QUESTION)})"
    mine = serve(pages(answer))
    for name in ("plain", "checked", "csp"):
        print(f"http://127.0.0.1:{mine.server_port}/{name}")
    input("依次打开上面三个地址，看这里打印什么。按回车结束。\n")
    mine.shutdown()
    other.shutdown()

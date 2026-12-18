from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from agent_core.web.errors import ApiError, invalid_request

MAX_BODY_BYTES = 1024 * 1024
"""本服务最大的合法请求约 8000 个字符，1 MiB 足够，再大直接拒绝。"""


class BodyTooLarge(Exception):
    pass


class BodyLimitMiddleware:
    """限制请求体大小。uvicorn 和 FastAPI 默认不限，一个几百 MB 的请求体会被整个读进内存。

    FastAPI 的 max_body_size 也能限制，但超限时直接回纯文本的 413，不是规格的统一错误格式。
    只有路由实际读取请求体时才检查 Content-Length，保留路由先返回 404 的机会。
    读取时还会累计实际字节数，超限时抛 BodyTooLarge，由 web/server.py 转成统一的 400。
    """

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        length = Headers(scope=scope).get("content-length", "").lstrip("0") or "0"
        # 前导零不影响数值。先比有效位数，避免对过长的数字串调用 int()。
        declared_too_large = (
            length.isascii()
            and length.isdigit()
            and (len(length) > len(str(MAX_BODY_BYTES)) or int(length) > MAX_BODY_BYTES)
        )

        received = 0

        async def counted_receive() -> Message:
            nonlocal received
            if declared_too_large:
                raise BodyTooLarge
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > MAX_BODY_BYTES:
                    raise BodyTooLarge
            return message

        await self._app(scope, counted_receive, send)


def too_large() -> ApiError:
    return invalid_request(["body"], "请求体超过 1 MiB")

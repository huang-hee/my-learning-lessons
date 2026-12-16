from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from agent_core.web.errors import ApiError, error_response, invalid_request

MAX_BODY_BYTES = 1024 * 1024
"""本服务最大的合法请求约 8000 个字符，1 MiB 足够，再大直接拒绝。"""


class BodyTooLarge(Exception):
    pass


class BodyLimitMiddleware:
    """限制请求体大小。uvicorn 和 FastAPI 默认不限，一个几百 MB 的请求体会被整个读进内存。

    FastAPI 的 max_body_size 也能限制，但超限时直接回纯文本的 413，不是规格的统一错误格式。
    带 Content-Length 的请求在读之前就拒绝；分块传输的请求边读边数，超了就抛 BodyTooLarge，
    由 web/server.py 转成和上面一样的 400。
    """

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        length = Headers(scope=scope).get("content-length", "")
        # 先比位数：8 位以上的数一定超过 1 MiB，也免得对几千位的数字串调用 int()
        if (
            length.isascii()
            and length.isdigit()
            and (len(length) > 7 or int(length) > MAX_BODY_BYTES)
        ):
            await error_response(too_large())(scope, receive, send)
            return

        received = 0

        async def counted_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > MAX_BODY_BYTES:
                    raise BodyTooLarge
            return message

        await self._app(scope, counted_receive, send)


def too_large() -> ApiError:
    return invalid_request(["body"], "请求体超过 1 MiB")

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Receive, Scope, Send

from agent_core.todo import unfinished

ALLOWED_METHODS = "GET, POST, OPTIONS"
ALLOWED_HEADERS = "Authorization, Content-Type, Idempotency-Key, Last-Event-ID"


# region 跨域
class CorsMiddleware:
    """来源在白名单里时，回写这个来源表示放行；不在白名单里时什么都不加，由浏览器拦截。

    不用 Starlette 自带的 CORSMiddleware：白名单外的预检它返回 400，
    并且仍带 Access-Control-Allow-Methods；
    规格要求预检一律 204、白名单外不带任何 Access-Control-Allow-* 头。
    另外，不带 Access-Control-Request-Method 的 OPTIONS 它也不当作预检处理。

    写成纯 ASGI 中间件（只改响应头这一条消息，不碰响应体），
    事件流照样一片一片地发出去，不会被攒起来；
    放在最外层，连 500 响应也带得上放行头，浏览器才能读到错误内容。
    """

    def __init__(self, app: ASGIApp, allowed_origins: frozenset[str]) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await self._app(scope, receive, send)


def add_allow_origin(headers: MutableHeaders, origin: str) -> None:
    """放行时回写请求的那个来源而不是 *：* 等于允许任何网页调用这个服务、读到响应。"""
    raise unfinished(8, "web/cors.py 的 add_allow_origin")


# endregion 跨域

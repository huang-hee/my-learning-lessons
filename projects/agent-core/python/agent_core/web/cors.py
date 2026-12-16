from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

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
        self._allowed = allowed_origins

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        origin = Headers(scope=scope).get("origin")
        allowed = origin if origin in self._allowed else None

        # 预检请求不需要鉴权：浏览器发预检时不会带 Authorization
        if scope["method"] == "OPTIONS":
            response = Response(status_code=204)
            if allowed is not None:
                add_allow_origin(response.headers, allowed)
                response.headers["Access-Control-Allow-Methods"] = ALLOWED_METHODS
                # 必须逐个写出 Authorization：按 Fetch 规范，通配符 * 不代表它
                response.headers["Access-Control-Allow-Headers"] = ALLOWED_HEADERS
                response.headers["Access-Control-Max-Age"] = "600"
            await response(scope, receive, send)
            return

        async def send_with_cors(message: Message) -> None:
            if message["type"] == "http.response.start" and allowed is not None:
                add_allow_origin(MutableHeaders(scope=message), allowed)
            await send(message)

        await self._app(scope, receive, send_with_cors if allowed is not None else send)


def add_allow_origin(headers: MutableHeaders, origin: str) -> None:
    """放行时回写请求的那个来源而不是 *：* 等于允许任何网页调用这个服务、读到响应。"""
    headers["Access-Control-Allow-Origin"] = origin
    # 响应内容随 Origin 变化，告诉缓存按 Origin 区分
    headers.add_vary_header("Origin")


# endregion 跨域

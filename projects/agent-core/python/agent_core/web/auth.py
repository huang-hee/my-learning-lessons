import re

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

from agent_core.hash import sha256
from agent_core.web.errors import ApiError, error_response

# 认证方案名按 HTTP 规范不区分大小写（bearer、BEARER 都可以），和密钥之间至少一个空格
BEARER = re.compile(r"bearer +(\S+)", re.IGNORECASE)


# region 鉴权
def owner_of(authorization: str | None, api_key_hashes: frozenset[str]) -> str | None:
    """校验 `Authorization: Bearer <密钥>`，返回调用方身份（密钥的 SHA-256）；不合法时返回 None。

    只比较哈希：服务里不保留明文密钥，数据库里的 owner 字段也只是哈希。
    """
    match = BEARER.fullmatch(authorization or "")
    owner = None if match is None else sha256(match.group(1))
    return owner if owner in api_key_hashes else None


class AuthMiddleware:
    """/v1/ 下的请求先鉴权，通过后把调用方身份放进 scope["state"]。

    处理函数用 web/deps.py 的 Owner 取出它。

    不写成 FastAPI 的依赖（Depends）：FastAPI 在执行依赖之前就读取、解析了请求体，
    没带密钥、请求体又不合法的请求会先得到 400；还有不存在的路径根本不会执行依赖。
    规格要求 /v1/ 下一律先鉴权：没带密钥的请求看不到参数错误，也看不到哪些路径存在。
    """

    def __init__(self, app: ASGIApp, api_key_hashes: frozenset[str]) -> None:
        self._app = app
        self._hashes = api_key_hashes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/v1/"):
            await self._app(scope, receive, send)
            return
        owner = owner_of(Headers(scope=scope).get("authorization"), self._hashes)
        if owner is None:
            error = ApiError(
                401,
                "unauthorized",
                "缺少或错误的 API Key",
                headers={"WWW-Authenticate": "Bearer"},
            )
            await error_response(error)(scope, receive, send)
            return
        scope.setdefault("state", {})["owner"] = owner
        await self._app(scope, receive, send)


# endregion 鉴权

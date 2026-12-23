"""中间件的另一种写法：先找密钥再决定放不放行。对外的状态码、响应头与课程的实现相同。"""

import re
from collections.abc import Mapping
from uuid import uuid4

from session_app.web.errors import ApiError, error_response
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{1,128}")


def needs_key(scope: Scope) -> bool:
    path: str = scope["path"]
    root: str = scope.get("root_path", "").rstrip("/")
    if path == root or path.startswith(f"{root}/"):
        path = path.removeprefix(root)
    return path.split("/")[1:2] == ["api"]


def bearer_key(headers: Headers) -> str | None:
    lines = headers.getlist("authorization")
    if len(lines) != 1:
        return None
    scheme, _, key = lines[0].partition(" ")
    key = key.lstrip(" ")
    if scheme.lower() != "bearer" or not key or re.search(r"\s", key):
        return None
    return key


def refuse() -> ApiError:
    return ApiError(401, "unauthorized", "缺少或错误的密钥", headers={"WWW-Authenticate": "Bearer"})


class AuthMiddleware:
    def __init__(self, app: ASGIApp, api_keys: Mapping[str, str]) -> None:
        self.app = app
        self.owners = {**api_keys}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not needs_key(scope):
            await self.app(scope, receive, send)
            return
        key = bearer_key(Headers(scope=scope))
        owner_id = None if key is None else self.owners.get(key)
        if owner_id is None:
            await error_response(refuse())(scope, receive, send)
            return
        scope.setdefault("state", {})["owner_id"] = owner_id
        await self.app(scope, receive, send)


class RequestIdMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        given = Headers(scope=scope).getlist("x-request-id")
        usable = len(given) == 1 and REQUEST_ID.fullmatch(given[0]) is not None
        request_id = given[0] if usable else str(uuid4())
        scope.setdefault("state", {})["request_id"] = request_id

        async def tag_and_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update({"x-request-id": request_id})
            await send(message)

        await self.app(scope, receive, tag_and_send)

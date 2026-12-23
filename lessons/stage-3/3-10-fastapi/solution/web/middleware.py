# region middleware-imports
import re
from collections.abc import Mapping
from uuid import uuid4

from app_logging import request_number
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from web.errors import ApiError, error_response

# endregion middleware-imports

# region auth
BEARER = re.compile(r"bearer +([^\s]+)", re.IGNORECASE | re.ASCII)


class AuthMiddleware:
    def __init__(self, app: ASGIApp, api_keys: Mapping[str, str]) -> None:
        self.app = app
        self.api_keys = dict(api_keys)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            path = scope["path"]
            root = scope.get("root_path", "").rstrip("/")
            if path == root or path.startswith(f"{root}/"):
                path = path[len(root) :]
            if path == "/api" or path.startswith("/api/"):
                values = Headers(scope=scope).getlist("authorization")
                match = BEARER.fullmatch(values[0]) if len(values) == 1 else None
                owner_id = self.api_keys.get(match[1]) if match else None
                if owner_id is None:
                    response = error_response(
                        ApiError(
                            401,
                            "unauthorized",
                            "缺少或错误的密钥",
                            headers={"WWW-Authenticate": "Bearer"},
                        )
                    )
                    await response(scope, receive, send)
                    return
                scope.setdefault("state", {})["owner_id"] = owner_id
        await self.app(scope, receive, send)


# endregion auth


# region request-id
REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{1,128}")


class RequestIdMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        values = Headers(scope=scope).getlist("x-request-id")
        request_id = (
            values[0] if len(values) == 1 and REQUEST_ID.fullmatch(values[0]) else str(uuid4())
        )
        scope.setdefault("state", {})["request_id"] = request_id

        async def send_with_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["x-request-id"] = request_id
            await send(message)

        token = request_number.set(request_id)
        try:
            await self.app(scope, receive, send_with_id)
        finally:
            request_number.reset(token)


# endregion request-id

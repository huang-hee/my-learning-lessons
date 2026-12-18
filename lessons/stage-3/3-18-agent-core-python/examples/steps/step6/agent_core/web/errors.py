from typing import Literal

from starlette.responses import JSONResponse

type ApiErrorCode = Literal[
    "invalid_request",
    "invalid_cursor",
    "unauthorized",
    "not_found",
    "idempotency_conflict",
    "session_busy",
    "approval_conflict",
    "run_not_waiting_approval",
    "invalid_tool_arguments",
    "internal_error",
    "not_implemented",
]


# region 接口错误
class ApiError(Exception):
    """业务代码抛出它，由 web/server.py 注册的处理函数统一转换成错误响应。

    响应体形如 `{ "error": { code, message, details } }`。
    """

    def __init__(
        self,
        status: int,
        code: ApiErrorCode,
        message: str,
        *,
        details: dict[str, object] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers or {}


def invalid_request(fields: list[str], message: str = "请求不合法") -> ApiError:
    return ApiError(
        400, "invalid_request", f"{message}：{'、'.join(fields)}", details={"fields": fields}
    )


def not_found(what: str) -> ApiError:
    return ApiError(404, "not_found", f"{what}不存在")


def error_response(error: ApiError) -> JSONResponse:
    body: dict[str, object] = {"code": error.code, "message": error.message}
    if error.details is not None:
        body["details"] = error.details
    return JSONResponse({"error": body}, status_code=error.status, headers=error.headers)


# endregion 接口错误

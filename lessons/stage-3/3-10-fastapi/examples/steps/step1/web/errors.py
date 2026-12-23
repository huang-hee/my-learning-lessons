# region errors-imports
from collections.abc import Mapping
from typing import Literal

from fastapi import Request
from starlette.responses import JSONResponse

# endregion errors-imports

# 除了 request_rejected，都是 2.8 登记过的错误码
type ApiErrorCode = Literal[
    "invalid_request",
    "unauthorized",
    "not_found",
    "payload_too_large",
    "unsupported_media_type",
    "rate_limited",
    "internal_error",
    "service_unavailable",
    "request_rejected",
]


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: ApiErrorCode,
        message: str,
        *,
        details: dict[str, object] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers


def invalid_request(fields: list[str], message: str = "请求不合法") -> ApiError:
    return ApiError(400, "invalid_request", message, details={"fields": fields})


def not_found(what: str = "会话") -> ApiError:
    return ApiError(404, "not_found", f"{what}不存在")


def error_response(error: ApiError) -> JSONResponse:
    body: dict[str, object] = {"code": error.code, "message": error.message}
    if error.details is not None:
        body["details"] = error.details
    return JSONResponse({"error": body}, status_code=error.status, headers=error.headers)


# region business
async def handle_api_error(_request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, ApiError)
    return error_response(error)


# endregion business

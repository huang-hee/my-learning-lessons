# region errors-imports
import logging
from collections.abc import Mapping
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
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


# region input
async def handle_validation(_request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, RequestValidationError)
    fields: list[str] = []
    for issue in error.errors():
        path = issue["loc"]
        field = str(path[1]) if len(path) > 1 and not isinstance(path[1], int) else "body"
        # 多余的字段名是客户端写的，编码不了的字符换成 ?
        field = field.encode(errors="replace").decode()
        if field not in fields:
            fields.append(field)
    return error_response(invalid_request(fields))


# endregion input


# region failures
logger = logging.getLogger(__name__)
# 状态码和错误码的对应关系同 2.8。没有登记的 4xx 用 request_rejected，5xx 用 internal_error
CODES: dict[int, ApiErrorCode] = {
    401: "unauthorized",
    413: "payload_too_large",
    415: "unsupported_media_type",
    429: "rate_limited",
    503: "service_unavailable",
}


def log_failure(request: Request, error: Exception) -> str | None:
    """把原始异常写进日志，返回请求编号。"""
    request_id: str | None = getattr(request.state, "request_id", None)
    logger.error("request_failed", extra={"request_id": request_id}, exc_info=error)
    return request_id


async def handle_http(request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, HTTPException)
    status = error.status_code
    if status in (404, 405):
        return error_response(not_found("接口"))
    if status == 400:
        return error_response(invalid_request(["body"], "请求体不是合法的 JSON"))
    if status < 500:
        code, message = CODES.get(status, "request_rejected"), str(error.detail)
    else:
        log_failure(request, error)
        code, message = CODES.get(status, "internal_error"), "服务暂时无法处理请求"
    return error_response(ApiError(status, code, message, headers=error.headers))


# endregion failures


# region internal
async def handle_unexpected(request: Request, error: Exception) -> JSONResponse:
    request_id = log_failure(request, error)
    headers = {"x-request-id": request_id} if request_id else None
    return error_response(ApiError(500, "internal_error", "服务内部错误", headers=headers))


def register_errors(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, handle_api_error)
    app.add_exception_handler(RequestValidationError, handle_validation)
    app.add_exception_handler(HTTPException, handle_http)
    app.add_exception_handler(Exception, handle_unexpected)


# endregion internal

import logging
from collections.abc import Mapping
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

type ApiErrorCode = Literal["invalid_request", "unauthorized", "not_found", "internal_error"]

logger = logging.getLogger(__name__)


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


async def handle_http(_request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, HTTPException)
    if error.status_code in (404, 405):
        return error_response(not_found("接口"))
    if error.status_code == 400:
        return error_response(invalid_request(["body"], "请求体不是合法的 JSON"))
    raise error


# endregion input


# region internal
async def handle_unexpected(request: Request, error: Exception) -> JSONResponse:
    request_id = getattr(request.state, "request_id", None)
    logger.error("处理请求失败，request_id=%s", request_id, exc_info=error)
    headers = {"x-request-id": request_id} if isinstance(request_id, str) else None
    return error_response(ApiError(500, "internal_error", "服务内部错误", headers=headers))


def register_errors(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, handle_api_error)
    app.add_exception_handler(RequestValidationError, handle_validation)
    app.add_exception_handler(HTTPException, handle_http)
    app.add_exception_handler(Exception, handle_unexpected)


# endregion internal

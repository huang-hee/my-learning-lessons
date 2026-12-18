import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp

from agent_core.app import Core
from agent_core.routes import events, health, runs, sessions
from agent_core.web.auth import AuthMiddleware
from agent_core.web.body_limit import BodyLimitMiddleware, BodyTooLarge, too_large
from agent_core.web.cors import CorsMiddleware
from agent_core.web.errors import ApiError, error_response, invalid_request, not_found
from agent_core.web.json_body import fields_of

logger = logging.getLogger(__name__)


# region 组装 HTTP 应用
def create_http_app(core: Core) -> ASGIApp:
    """每个请求依次经过：跨域（含预检）→ 鉴权（/v1/ 下）→ 请求体大小 → FastAPI 的路由和处理函数。

    中间件直接一层层包起来，而不是用 app.add_middleware：
    FastAPI 把自己的错误处理（500 响应）放在所有 add_middleware 的外面，
    跨域中间件要包在它外面，500 响应才带得上放行头。
    """
    api = FastAPI(
        openapi_url=None,
        docs_url=None,
        redoc_url=None,
        # 没带 Content-Type 的请求体也按 JSON 解析（规格没有要求必须带）。
        # FastAPI 默认拒绝它，是为了防止跨站表单伪造请求；这里的接口都要 Authorization 头，
        # 浏览器跨站发不出这个头，不靠检查 Content-Type 防范
        strict_content_type=False,
    )
    api.state.core = core
    api.include_router(health.router)
    for module in (runs, events, sessions):
        api.include_router(module.router, prefix="/v1")

    api.add_exception_handler(ApiError, handle_api_error)
    api.add_exception_handler(RequestValidationError, handle_validation_error)
    api.add_exception_handler(HTTPException, handle_http_exception)
    api.add_exception_handler(BodyTooLarge, handle_body_too_large)
    api.add_exception_handler(Exception, handle_unexpected)

    return CorsMiddleware(
        AuthMiddleware(BodyLimitMiddleware(api), core.api_key_hashes), core.cors_origins
    )


# endregion 组装 HTTP 应用


# region 错误响应
async def handle_api_error(request: Request, error: Exception) -> Response:
    assert isinstance(error, ApiError)
    return error_response(error)


async def handle_validation_error(request: Request, error: Exception) -> Response:
    """FastAPI 默认对参数错误返回 422 和自己的格式。

    规格要求 400 invalid_request，details.fields 列出字段。
    """
    assert isinstance(error, RequestValidationError)
    return error_response(invalid_request(fields_of(error.errors())))


async def handle_http_exception(request: Request, error: Exception) -> Response:
    """路由没匹配上时 Starlette 抛 404 或 405，规格要求一律 404 not_found；
    FastAPI 解析请求体失败（如嵌套太深、读请求体时出错）时抛 400。"""
    assert isinstance(error, HTTPException)
    if error.status_code in (404, 405):
        return error_response(not_found("接口"))
    if error.status_code == 400:
        # 分块传输的请求体超限时，BodyLimitMiddleware 抛的 BodyTooLarge 被 FastAPI 包成了这个 400
        if isinstance(error.__cause__, BodyTooLarge):
            return error_response(too_large())
        return error_response(invalid_request(["body"], "请求体不是合法的 JSON"))
    return error_response(ApiError(error.status_code, "internal_error", str(error.detail)))


async def handle_body_too_large(request: Request, error: Exception) -> Response:
    return error_response(too_large())


async def handle_unexpected(request: Request, error: Exception) -> Response:
    logger.error("处理请求时出现未预期的错误", exc_info=error)
    return JSONResponse(
        {"error": {"code": "internal_error", "message": "服务内部错误"}}, status_code=500
    )


# endregion 错误响应

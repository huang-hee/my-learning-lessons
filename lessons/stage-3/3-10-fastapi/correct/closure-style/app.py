"""另一种正确写法：中间件和错误处理都用装饰器写在 create_app 里，仓储放在 lifespan 的状态里。"""

import logging
import traceback
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from session_repository import open_memory_repository
from session_service import new_session_id, utc_now
from starlette.exceptions import HTTPException
from web.errors import ApiError
from web.routes import router

ALLOWED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")


def body(code, message, **details):
    error = {"code": code, "message": message}
    if details:
        error["details"] = details
    return {"error": error}


def create_app(
    *, api_keys, open_repository=open_memory_repository, now=utc_now, new_id=new_session_id
):
    log = logging.getLogger("closure_style")

    async def lifespan(app):
        async with open_repository() as repository:
            yield {"repository": repository, "now": now, "new_id": new_id}

    from contextlib import asynccontextmanager

    app = FastAPI(lifespan=asynccontextmanager(lifespan), redirect_slashes=False)

    @app.middleware("http")
    async def check_key(request: Request, call_next):
        if request.url.path == "/api" or request.url.path.startswith("/api/"):
            words = request.headers.get("authorization", "").split()
            known = len(words) == 2 and words[0].lower() == "bearer" and words[1] in api_keys
            if not known:
                return JSONResponse(
                    body("unauthorized", "请先登录"), 401, headers={"WWW-Authenticate": "Bearer"}
                )
            request.state.owner = api_keys[words[1]]
        return await call_next(request)

    @app.middleware("http")
    async def number(request: Request, call_next):
        given = request.headers.getlist("x-request-id")
        valid = len(given) == 1 and 0 < len(given[0]) <= 128 and set(given[0]) <= ALLOWED
        request.state.number = given[0] if valid else str(uuid.uuid4())
        log.info("收到 %s %s", request.method, request.url.path)
        response = await call_next(request)
        response.headers["x-request-id"] = request.state.number
        return response

    def report(request: Request, error: Exception) -> None:
        trace = "".join(traceback.format_exception(error))
        log.critical("请求 %s 失败\n%s", request.state.number, trace)

    @app.exception_handler(ApiError)
    async def business(request: Request, error: ApiError):
        return JSONResponse(
            body(error.code, error.message, **(error.details or {})),
            error.status,
            headers=error.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, error: RequestValidationError):
        names = {
            item["loc"][1] if len(item["loc"]) > 1 and isinstance(item["loc"][1], str) else "body"
            for item in error.errors()
        }
        return JSONResponse(body("invalid_request", "请检查参数", fields=sorted(names)), 400)

    @app.exception_handler(HTTPException)
    async def http(request: Request, error: HTTPException):
        code = error.status_code
        if code in {404, 405}:
            return JSONResponse(body("not_found", "没有这个接口"), 404)
        if code >= 500:
            report(request, error)
            name = "service_unavailable" if code == 503 else "internal_error"
            return JSONResponse(body(name, "稍后再试"), code, headers=error.headers)
        name = "rate_limited" if code == 429 else f"http_{code}"
        return JSONResponse(body(name, "请求被拒绝"), code, headers=error.headers)

    @app.exception_handler(Exception)
    async def unknown(request: Request, error: Exception):
        report(request, error)
        return JSONResponse(
            body("internal_error", "出错了"), 500, headers={"x-request-id": request.state.number}
        )

    @app.get("/healthz")
    async def health():
        return {"ok": True}

    app.include_router(router, prefix="/api")
    return app

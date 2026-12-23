# region factory-imports
import sys
from collections.abc import AsyncIterator, Callable, Mapping
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import datetime

from app_logging import configure_logging
from fastapi import FastAPI
from session_repository import SessionRepository, open_memory_repository
from session_service import new_session_id, utc_now
from web.errors import ApiError, handle_api_error
from web.middleware import AuthMiddleware, RequestIdMiddleware
from web.routes import router

# endregion factory-imports


# region factory
def create_app(
    *,
    api_keys: Mapping[str, str],
    open_repository: Callable[[], AbstractAsyncContextManager[SessionRepository]] = (
        open_memory_repository
    ),
    now: Callable[[], datetime] = utc_now,
    new_id: Callable[[], str] = new_session_id,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with open_repository() as repository:
            app.state.repository = repository
            try:
                yield
            finally:
                del app.state.repository

    app = FastAPI(lifespan=lifespan, redirect_slashes=False)
    app.state.now = now
    app.state.new_id = new_id

    @app.get("/healthz")
    async def health() -> dict[str, bool]:
        return {"ok": True}

    app.include_router(router)
    app.add_middleware(AuthMiddleware, api_keys=dict(api_keys))
    app.add_middleware(RequestIdMiddleware)
    app.add_exception_handler(ApiError, handle_api_error)
    return app


# endregion factory


configure_logging(sys.stderr)
# 只在本机演示使用的假密钥。Uvicorn 读取 app:app。
app = create_app(api_keys={"demo": "demo-owner", "guest": "guest-owner"})

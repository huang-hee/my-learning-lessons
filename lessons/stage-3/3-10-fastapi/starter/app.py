# region factory-imports
import sys
from collections.abc import Callable, Mapping
from contextlib import AbstractAsyncContextManager
from datetime import datetime

from app_logging import configure_logging
from fastapi import FastAPI
from session_repository import (
    MemorySessionRepository,
    SessionRepository,
    open_memory_repository,
)
from session_service import new_session_id, utc_now
from web.errors import ApiError, handle_api_error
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
    app = FastAPI(redirect_slashes=False)
    app.state.repository = MemorySessionRepository()
    app.state.now = now
    app.state.new_id = new_id

    @app.get("/healthz")
    async def health() -> dict[str, bool]:
        return {"ok": True}

    app.include_router(router)
    app.add_exception_handler(ApiError, handle_api_error)
    return app


# endregion factory


configure_logging(sys.stderr)
# 只在本机演示使用的假密钥。Uvicorn 读取 app:app。
app = create_app(api_keys={"demo": "demo-owner", "guest": "guest-owner"})

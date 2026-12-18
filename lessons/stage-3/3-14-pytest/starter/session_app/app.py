from collections.abc import AsyncIterator, Callable, Mapping
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import datetime

from fastapi import FastAPI

from session_app.session_repository import SessionRepository, open_memory_repository
from session_app.session_service import new_session_id, utc_now
from session_app.web.errors import register_errors
from session_app.web.middleware import AuthMiddleware, RequestIdMiddleware
from session_app.web.routes import router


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
    register_errors(app)
    return app


# endregion factory

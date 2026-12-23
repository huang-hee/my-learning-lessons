"""提交失败时，客户端收到什么：取决于提交在构造响应之前还是之后。"""

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from examples.stale_connection import cut_connections
from examples.support import SessionRow, open_database, run, session_row

app = FastAPI()


# region dependency
async def session(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.database.request() as db:
        yield db


@app.post("/commit-late/{session_id}", status_code=201)
async def commit_late(
    session_id: str, request: Request, db: Annotated[AsyncSession, Depends(session)]
) -> dict[str, str]:
    db.add(session_row(session_id))
    await db.flush()
    cut_connections(request.app.state.url)
    return {"id": session_id}


# endregion dependency


# region block
@app.post("/commit-first/{session_id}", status_code=201)
async def commit_first(session_id: str, request: Request) -> dict[str, str]:
    async with request.app.state.database.request() as db:
        db.add(session_row(session_id))
        await db.flush()
        cut_connections(request.app.state.url)
    return {"id": session_id}


@app.exception_handler(OperationalError)
async def database_unavailable(_request: Request, _error: Exception) -> JSONResponse:
    return JSONResponse({"error": "database_unavailable"}, status_code=503)


# endregion block


# region main
async def main(url: str) -> None:
    async with open_database(url) as database:
        app.state.database, app.state.url = database, url
        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://example.test") as client:
            for path in ("commit-late", "commit-first"):
                response = await client.post(f"/{path}/ses_{path}")
                async with database.request() as db:
                    saved = await db.get(SessionRow, f"ses_{path}") is not None
                print(f"{path}：客户端收到 {response.status_code}，库里有这条记录：{saved}")


if __name__ == "__main__":
    run(main)
# endregion main

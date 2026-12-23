import asyncio
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from starlette.types import ASGIApp, Message, Receive, Scope, Send


# region transaction
async def transaction() -> AsyncIterator[list[str]]:
    rows: list[str] = []
    yield rows
    print("  提交事务：失败")
    raise RuntimeError("数据库连接断开")


app = FastAPI()


@app.post("/after-response", status_code=201)
async def after_response(rows: Annotated[list[str], Depends(transaction)]) -> dict[str, bool]:
    rows.append("第一份资料")
    print("  处理函数返回")
    return {"created": True}


@app.post("/before-response", status_code=201)
async def before_response(
    rows: Annotated[list[str], Depends(transaction, scope="function")],
) -> dict[str, bool]:
    rows.append("第一份资料")
    print("  处理函数返回")
    return {"created": True}


# endregion transaction


# region watch
class ShowSending:
    """包在应用外面，打印响应头什么时候交给服务器。"""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def show(message: Message) -> None:
            if message["type"] == "http.response.start":
                print("  发出响应头", message["status"])
            await send(message)

        await self.app(scope, receive, show)


# endregion watch


async def main() -> None:
    transport = ASGITransport(app=ShowSending(app), raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://lesson") as client:
        for path in ("/after-response", "/before-response"):
            print(path)
            response = await client.post(path)
            print("  客户端收到", response.status_code)


if __name__ == "__main__":
    asyncio.run(main())

import asyncio
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient

# region dependency
app = FastAPI()


async def borrowed() -> AsyncIterator[object]:
    print("借出")
    try:
        yield object()
    finally:
        print("归还")


Borrowed = Annotated[object, Depends(borrowed)]


@app.get("/")
async def read(left: Borrowed, right: Borrowed) -> dict[str, bool]:
    print("运行处理函数")
    return {"same": left is right}


# endregion dependency


# region client
async def main() -> None:
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://lesson") as client,
    ):
        for _ in range(2):
            print((await client.get("/")).json())


if __name__ == "__main__":
    asyncio.run(main())
# endregion client

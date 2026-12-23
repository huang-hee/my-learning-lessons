import asyncio
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, HTTPException
from httpx import ASGITransport, AsyncClient, Response
from pydantic import BaseModel, ConfigDict, Field

app = FastAPI()


# region routes
class MessageBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    session_id: UUID
    content: str


@app.post("/messages")
async def add_message(body: MessageBody) -> None: ...


@app.get("/limited")
async def limited() -> None:
    raise HTTPException(429, "请求太多，稍后再试", headers={"Retry-After": "3"})


@app.get("/leaky")
async def leaky() -> None:
    try:
        raise OSError("连接 db-1.internal:5432 失败")
    except OSError as error:
        raise HTTPException(503, str(error)) from error


# endregion routes


# region loose-id
class LooseIdBody(MessageBody):
    session_id: Annotated[UUID, Field(strict=False)]


@app.post("/loose-id")
async def add_with_loose_id(body: LooseIdBody) -> str:
    return type(body.session_id).__name__


# endregion loose-id


def show(label: str, response: Response) -> None:
    print(f"{label} {response.status_code} {response.text}")


async def main() -> None:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://lesson") as client:
        # region invalid
        session_id = "0b8f6f0e-6c0f-4a53-9d5e-1a2b3c4d5e6f"
        bad = await client.post("/messages", json={"session_id": session_id, "content": 7})
        for issue in bad.json()["detail"]:
            print(bad.status_code, issue["loc"], issue["msg"], "input =", issue["input"])
        # endregion invalid
        good = {"session_id": session_id, "content": "你好"}
        show("单独放宽 session_id", await client.post("/loose-id", json=good))
        show("路径不存在", await client.get("/nothing"))
        show("方法未注册", await client.delete("/messages"))
        limited_response = await client.get("/limited")
        show("主动抛出", limited_response)
        print("  Retry-After", limited_response.headers["retry-after"])
        show("把异常原文当 detail", await client.get("/leaky"))


if __name__ == "__main__":
    asyncio.run(main())

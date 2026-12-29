"""把 Desk 接成 HTTP 服务。这个文件不用改。

在练习目录单独启动，它打印监听的地址，按 Ctrl+C 停下：
uv run --project ../../lessons/stage-7/7-5-python-rag-deploy-deep-dive python server.py
"""

import asyncio
import logging
import socket
import sys
from contextvars import ContextVar

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel

from desk import Desk
from outside import ModelBusy, QuotaModel, SlowDirectory
from policies import CLAUSES

DEADLINE = 1.0  # 一个问题最多等几秒
READABLE = {
    "lin": frozenset({"travel"}),
    "mei": frozenset({"travel", "finance"}),
}

request_id: ContextVar[str] = ContextVar("request_id", default="-")


class Question(BaseModel):
    user: str  # 教学服务直接信它；真实服务从登录状态里取
    text: str


def create_app(desk: Desk) -> FastAPI:
    app = FastAPI()
    log = logging.getLogger("http")

    @app.get("/healthz")
    async def healthz() -> dict[str, str]:
        return desk.health()

    @app.post("/ask")
    async def ask(question: Question, request: Request) -> dict[str, object]:
        request_id.set(request.headers.get("x-request-id", "-"))
        log.info("ask user=%s", question.user)
        try:
            async with asyncio.timeout(DEADLINE):
                answer = await desk.answer(question.user, question.text)
        except TimeoutError:
            log.warning("504 deadline=%.1fs", DEADLINE)
            raise HTTPException(504, "没有在限定时间内答完") from None
        except ModelBusy:
            log.error("502 model refused")
            raise HTTPException(502, "模型服务拒绝了这次调用") from None
        log.info("200 sources=%s", ",".join(clause.ref for clause in answer.sources) or "none")
        return {"text": answer.text, "sources": [clause.ref for clause in answer.sources]}

    return app


class WithRequestId(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id.get()
        return True


def main() -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.addFilter(WithRequestId())
    logging.basicConfig(
        level=logging.INFO,
        handlers=[handler],
        format="%(asctime)s.%(msecs)03d %(name)-9s %(request_id)-3s %(message)s",
        datefmt="%H:%M:%S",
    )
    desk = Desk(
        SlowDirectory(READABLE, seconds=0.3),
        QuotaModel(quota=2, seconds=0.2, long_seconds=2.5),
        CLAUSES,
    )
    config = uvicorn.Config(create_app(desk), log_config=None, access_log=False)
    logging.getLogger("uvicorn.error").setLevel(logging.WARNING)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))  # 端口由系统分配
        print(f"服务地址 http://127.0.0.1:{sock.getsockname()[1]}", flush=True)
        uvicorn.Server(config).run(sockets=[sock])


if __name__ == "__main__":
    main()

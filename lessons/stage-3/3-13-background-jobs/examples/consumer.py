"""可用文件闸门停在第 N 次模型调用，不依赖模型耗时。"""

import asyncio
import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["SUMMARY_TARGET"])
from job_store import JobStore  # noqa: E402
from worker import Worker  # noqa: E402


class StopEvent(asyncio.Event):
    def set(self) -> None:
        super().set()
        print("收到退出信号", flush=True)


async def main() -> None:
    store = JobStore(os.environ["SUMMARY_DATABASE"], lease_seconds=120)
    gate = Path(sys.argv[2])
    halt_on = sys.argv[3]

    async def summarize(document: str) -> str:
        print(f"开始资料 {document}", flush=True)
        if document == halt_on:
            while not gate.exists():
                await asyncio.sleep(0.02)
        return f"摘要 {document}"

    worker = Worker(store, summarize)
    if sys.argv[1] == "serve":
        await worker.serve(StopEvent())
    else:
        await worker.run_once(asyncio.Event())
        print("本次消费结束", flush=True)


if __name__ == "__main__":
    # psycopg 的异步连接在 Windows 上要用 SelectorEventLoop
    factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    asyncio.run(main(), loop_factory=factory)

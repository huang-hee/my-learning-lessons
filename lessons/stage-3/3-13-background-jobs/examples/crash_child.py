"""消费者子进程：运行到指定的位置就停住，等着被结束。"""

import asyncio
import os
import sys

from support import Job, JobStore, Worker, run


# region halt
async def halt() -> None:
    print("停在这里", flush=True)
    await asyncio.Event().wait()


class HaltingStore(JobStore):
    async def claim(self) -> Job | None:
        job = await super().claim()
        if where == "领取后":
            await halt()
        return job

    async def commit_summary(self, job: Job, position: int, summary: str) -> bool:
        if where == "模型返回后":
            await halt()
        return await super().commit_summary(job, position, summary)

    async def finish(self, job: Job) -> bool:
        if where == "汇总前":
            await halt()
        return await super().finish(job)


# endregion halt


async def summarize(document: str) -> str:
    print(f"调用模型 {document}", flush=True)
    return f"摘要 {document}"


async def main() -> None:
    store = HaltingStore(os.environ["SUMMARY_DATABASE"], lease_seconds=120)
    await Worker(store, summarize).run_once(asyncio.Event())
    print("本次消费结束", flush=True)


where = sys.argv[1]
run(main())

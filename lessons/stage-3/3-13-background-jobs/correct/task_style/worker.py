"""另一种写法：心跳是单独的任务，信号用 signal.signal 注册，用 match 区分失败。"""

import asyncio
import logging
import random
import signal
from collections.abc import Awaitable, Callable

import psycopg
from job_store import Job, JobStore, PermanentFailure, TransientFailure

log = logging.getLogger("summary.worker")
Summarize = Callable[[str], Awaitable[str]]


def full_jitter(attempts: int) -> float:
    """2.13 的公式：0 到上限之间均匀取值。"""
    return random.random() * min(64, 2 ** (attempts - 1))


class Worker:
    def __init__(self, store: JobStore, summarize: Summarize, *, heartbeat: float = 3.0) -> None:
        self.store = store
        self.summarize = summarize
        self.heartbeat = heartbeat

    async def beat(self, job: Job) -> None:
        while True:
            await asyncio.sleep(self.heartbeat)
            try:
                kept = await self.store.renew(job)
            except psycopg.OperationalError:
                log.exception("续租时连不上数据库")
                continue
            if not kept:
                log.info("失去租约 %s", job.id)
                return

    async def documents(self, job: Job, stop: asyncio.Event) -> None:
        while (item := await self.store.next_document(job.id)) is not None:
            if stop.is_set():
                await self.store.release(job)
                return
            log.info("开始第 %s 篇", item.position)
            async with asyncio.timeout(30):
                text = await self.summarize(item.document)
            if not await self.store.commit_summary(job, item.position, text):
                return
        await self.store.finish(job)

    async def process(self, job: Job, stop: asyncio.Event) -> None:
        work = asyncio.create_task(self.documents(job, stop))
        pulse = asyncio.create_task(self.beat(job))
        try:
            await asyncio.wait({work, pulse}, return_when=asyncio.FIRST_COMPLETED)
            if work.done():
                work.result()
        except Exception as error:
            match error:
                case PermanentFailure():
                    wait = None
                case (
                    TransientFailure()
                    | TimeoutError()
                    | ConnectionError()
                    | psycopg.OperationalError()
                ):
                    wait = full_jitter(job.attempts)
                case _:
                    log.error("任务 %s 出错", job.id, exc_info=error)
                    wait = None
            await self.store.fail(job, repr(error), retry_after=wait)
        finally:
            for task in (work, pulse):
                task.cancel()
            await asyncio.gather(work, pulse, return_exceptions=True)

    async def run_once(self, stop: asyncio.Event) -> bool:
        job = None if stop.is_set() else await self.store.claim()
        if job is not None:
            await self.process(job, stop)
        return job is not None

    async def serve(self, stop: asyncio.Event) -> None:
        loop = asyncio.get_running_loop()
        previous = signal.signal(signal.SIGTERM, lambda *_: loop.call_soon_threadsafe(stop.set))
        pause = 0.1
        try:
            while not stop.is_set():
                try:
                    if await self.run_once(stop):
                        pause = 0.1
                        continue
                    pause = 0.1
                except psycopg.Error:
                    log.exception("数据库出错")
                    pause = min(pause * 2, 5)
                waited = 0.0
                while waited < pause and not stop.is_set():
                    await asyncio.sleep(0.05)
                    waited += 0.05
        finally:
            signal.signal(signal.SIGTERM, previous)

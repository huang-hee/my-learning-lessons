"""独立消费者，一次只处理一个摘要任务。"""

import asyncio
import signal
from collections.abc import Awaitable, Callable

from job_store import Job, JobStore

Summarize = Callable[[str], Awaitable[str]]


class Worker:
    def __init__(self, store: JobStore, summarize: Summarize, *, heartbeat: float = 3.0) -> None:
        if not 0 < heartbeat < store.lease_seconds:
            raise ValueError("续租间隔必须小于租约时长")
        self.store = store
        self.summarize = summarize
        self.heartbeat = heartbeat

    async def _model(self, document: str) -> str:
        async with asyncio.timeout(30):
            return await self.summarize(document)

    # region with-heartbeat
    async def process_with_heartbeat(self, job: Job, stop: asyncio.Event) -> None:
        task = asyncio.create_task(self.process_documents(job, stop))
        try:
            while True:
                done, _ = await asyncio.wait({task}, timeout=self.heartbeat)
                if done:
                    task.result()
                    return
                if not await self.store.renew(job):
                    return
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    # endregion with-heartbeat

    # region process-job
    async def process(self, job: Job, stop: asyncio.Event) -> None:
        try:
            await self.process_with_heartbeat(job, stop)
        except Exception as error:
            delay = 2 ** min(job.attempts - 1, 6)
            await self.store.fail(job, type(error).__name__, retry_after=delay)

    # endregion process-job

    # region process-documents
    async def process_documents(self, job: Job, stop: asyncio.Event) -> None:
        while not stop.is_set():
            item = await self.store.next_document(job.id)
            if stop.is_set():
                break
            if item is None:
                await self.store.finish(job)
                return
            summary = await self._model(item.document)
            if not await self.store.commit_summary(job, item.position, summary):
                return
        await self.store.release(job)

    # endregion process-documents

    async def run_once(self, stop: asyncio.Event) -> bool:
        if stop.is_set():
            return False
        job = await self.store.claim()
        if job is None:
            return False
        await self.process(job, stop)
        return True

    # region serve
    async def serve(self, stop: asyncio.Event) -> None:
        loop = asyncio.get_running_loop()
        loop.add_signal_handler(signal.SIGTERM, stop.set)
        try:
            while not stop.is_set():
                if not await self.run_once(stop):
                    try:
                        await asyncio.wait_for(stop.wait(), timeout=0.2)
                    except TimeoutError:
                        pass
        finally:
            loop.remove_signal_handler(signal.SIGTERM)

    # endregion serve

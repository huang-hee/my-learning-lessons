"""独立消费者，一次只处理一个摘要任务。"""

# region imports
import asyncio
import logging
import random
import signal
from collections.abc import Awaitable, Callable
from contextlib import suppress

from job_store import InsufficientQuota, Job, JobStore, PermanentFailure, TransientFailure
from psycopg import OperationalError

logger = logging.getLogger(__name__)
Summarize = Callable[[str], Awaitable[str]]
# 已知过一会儿多半会恢复的错误：限流和 5xx、超时、连接断开、数据库连不上或等锁超时。
# 没列在这里的都不重试
RETRYABLE = (TransientFailure, TimeoutError, ConnectionError, OperationalError)
# endregion imports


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
                try:
                    if not await self.store.renew(job):
                        return
                except OperationalError as error:
                    # 少续一次不要紧，租约还没到期就等下一次心跳
                    logger.warning("这次续租没有成功：%s", error)
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    # endregion with-heartbeat

    # region process-job
    async def process(self, job: Job, stop: asyncio.Event) -> None:
        try:
            await self.process_with_heartbeat(job, stop)
        except RETRYABLE as error:
            longest = 2 ** min(job.attempts - 1, 6)
            delay = longest * random.uniform(0.5, 1)
            await self.store.fail(job, repr(error), retry_after=delay)
        except PermanentFailure as error:
            await self.store.fail(job, repr(error), retry_after=None)
        except Exception as error:
            # 没有预料到的多半是程序错误，重试只会重复付费。留下堆栈，进死信等人处理
            logger.exception("任务 %s 遇到没有预料到的错误", job.id)
            await self.store.fail(job, repr(error), retry_after=None)

    # endregion process-job

    # region process-documents
    async def process_documents(self, job: Job, stop: asyncio.Event) -> None:
        while not stop.is_set():
            item = await self.store.next_document(job.id)
            if item is None:
                await self.store.finish(job)
                return
            if not await self.store.can_charge(job):
                raise InsufficientQuota("额度不足")
            if stop.is_set():
                break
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
        failures = 0
        try:
            while not stop.is_set():
                try:
                    worked = await self.run_once(stop)
                    failures = 0
                    delay = 0 if worked else 0.2
                except OperationalError as error:
                    failures += 1
                    delay = min(0.2 * 2 ** (failures - 1), 10) * random.uniform(0.5, 1)
                    logger.warning("数据库暂时不可用，稍后再试：%s", error)
                if delay:
                    with suppress(TimeoutError):
                        await asyncio.wait_for(stop.wait(), timeout=delay)
        finally:
            loop.remove_signal_handler(signal.SIGTERM)

    # endregion serve

import asyncio
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio


# region worker
@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def jobs() -> AsyncIterator[asyncio.Queue[str]]:
    queue: asyncio.Queue[str] = asyncio.Queue()

    async def worker() -> None:
        while True:
            await queue.get()
            queue.task_done()

    task = asyncio.create_task(worker())
    yield queue
    task.cancel()


@pytest.mark.asyncio(loop_scope="module")
async def test_same_loop(jobs: asyncio.Queue[str]) -> None:
    jobs.put_nowait("复盘")
    await jobs.join()


@pytest.mark.asyncio
async def test_other_loop(jobs: asyncio.Queue[str]) -> None:
    jobs.put_nowait("计划")
    async with asyncio.timeout(1):
        await jobs.join()


# endregion worker

import asyncio
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio


# region mismatch
@pytest_asyncio.fixture(scope="module")
async def queue() -> AsyncIterator[asyncio.Queue[str]]:
    yield asyncio.Queue()


@pytest.mark.asyncio
async def test_queue_starts_empty(queue: asyncio.Queue[str]) -> None:
    assert queue.empty()


# endregion mismatch

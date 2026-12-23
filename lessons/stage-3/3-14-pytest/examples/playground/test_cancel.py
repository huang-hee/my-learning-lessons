import asyncio
import logging
from collections.abc import AsyncIterator

import pytest

from examples.playground import replies


# region cancel
@pytest.mark.asyncio
async def test_cancel_keeps_received_text(caplog: pytest.LogCaptureFixture) -> None:
    waiting = asyncio.Event()

    async def chunks() -> AsyncIterator[str]:
        yield "你好"
        waiting.set()
        await asyncio.Event().wait()

    saved: list[str] = []
    with caplog.at_level(logging.INFO, logger=replies.__name__):
        task = asyncio.create_task(replies.save_reply(chunks(), saved))
        async with asyncio.timeout(1):
            await waiting.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    assert task.cancelled()
    assert saved == ["你好"]
    record = caplog.records[-1]
    assert (record.levelname, record.getMessage()) == ("INFO", "reply_saved")
    assert record.__dict__["size"] == 2


# endregion cancel

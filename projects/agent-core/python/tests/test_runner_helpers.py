import asyncio
import time

import pytest

from agent_core.events.event_bus import SUBSCRIPTION_LIMIT, EventBus
from agent_core.runner.deadline import ABANDONED, ToolTimedOut, wait_at_most
from agent_core.runner.tool_call import parse_arguments
from agent_core.store.events import RunEvent


def event(run_id: str, seq: int) -> RunEvent:
    return RunEvent(run_id=run_id, seq=seq, type="message.delta", data={}, created_at="")


class TestWaitAtMost:
    async def test_tool_ignoring_cancellation_does_not_block(self) -> None:
        stop = asyncio.Event()

        async def stubborn() -> int:
            while not stop.is_set():
                try:
                    await asyncio.sleep(10)
                except asyncio.CancelledError:
                    continue
            return 1

        started = time.monotonic()
        with pytest.raises(ToolTimedOut):
            await wait_at_most(stubborn(), 0.05)
        assert time.monotonic() - started < 1
        # 被放弃的任务还在跑，引用留在 ABANDONED 里；让它停下后自己移走
        assert len(ABANDONED) == 1
        stop.set()
        for task in list(ABANDONED):
            task.cancel()
        await asyncio.sleep(0.01)
        assert not ABANDONED

    async def test_result_and_errors_pass_through(self) -> None:
        async def value() -> int:
            return 42

        async def boom() -> int:
            raise ValueError("工具出错")

        assert await wait_at_most(value(), 1) == 42
        with pytest.raises(ValueError, match="工具出错"):
            await wait_at_most(boom(), 1)

    async def test_outer_cancellation_cancels_tool(self) -> None:
        cancelled = asyncio.Event()

        async def slow() -> None:
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                cancelled.set()
                raise

        outer = asyncio.create_task(wait_at_most(slow(), 10))
        await asyncio.sleep(0.01)
        outer.cancel()
        with pytest.raises(asyncio.CancelledError):
            await outer
        await asyncio.wait_for(cancelled.wait(), 1)

    async def test_own_timeout_error_is_not_a_tool_timeout(self) -> None:
        async def raises_timeout() -> None:
            raise TimeoutError

        with pytest.raises(TimeoutError):
            await wait_at_most(raises_timeout(), 1)


@pytest.mark.parametrize(
    ("raw", "parsed"),
    [
        ('{"a": 1}', {"a": 1}),
        ('{"expression": "1+', None),
        ("[1]", None),
        ("3", None),
        ('{"a": NaN}', None),
        ('{"a": "\\ud800"}', None),
        ("[" * 100_000 + "]" * 100_000, None),
    ],
)
def test_parse_arguments(raw: str, parsed: dict[str, object] | None) -> None:
    assert parse_arguments(raw) == parsed


class TestEventBus:
    async def test_only_subscribers_of_that_run(self) -> None:
        bus = EventBus()
        with bus.subscribe("a") as a, bus.subscribe("b") as b:
            bus.publish(event("a", 1))
            assert await a.next() == event("a", 1)
            bus.close()
            assert await b.next() is None
        assert bus.subscriber_count("a") == 0

    async def test_unsubscribe_keeps_newer_group(self) -> None:
        bus = EventBus()
        with bus.subscribe("a"):
            pass
        with bus.subscribe("a") as second:
            bus.publish(event("a", 1))
            assert await second.next() == event("a", 1)

    async def test_slow_subscriber_needs_replay_after_overflow(self) -> None:
        bus = EventBus()
        with bus.subscribe("a") as slow:
            for seq in range(1, SUBSCRIPTION_LIMIT + 1):
                bus.publish(event("a", seq))
            assert not slow.needs_replay

            bus.publish(event("a", SUBSCRIPTION_LIMIT + 1))
            assert slow.needs_replay
            assert await slow.next() is None

            bus.close()
            assert not slow.needs_replay
            assert await slow.next() is None

    async def test_subscribe_after_close_ends_immediately(self) -> None:
        bus = EventBus()
        bus.close()
        with bus.subscribe("a") as late:
            assert await asyncio.wait_for(late.next(), 1) is None

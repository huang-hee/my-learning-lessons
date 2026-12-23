import asyncio
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager

from agent_core.store.events import RunEvent


class Signal:
    """只告诉连接「又有新事件了」，事件本身由连接查库取，所以没有积压要处理。"""

    def __init__(self) -> None:
        self._changed = asyncio.Event()
        self.closed = False

    def clear(self) -> None:
        self._changed.clear()

    def notify(self) -> None:
        self._changed.set()

    async def wait(self) -> None:
        await self._changed.wait()


class EventBus:
    def __init__(self) -> None:
        self._signals: list[tuple[str, Signal]] = []
        self._closed = False

    @contextmanager
    def subscribe(self, run_id: str) -> Iterator[Signal]:
        signal = Signal()
        signal.closed = self._closed
        entry = (run_id, signal)
        self._signals.append(entry)
        try:
            yield signal
        finally:
            self._signals.remove(entry)

    def publish(self, event: RunEvent) -> None:
        for run_id, signal in self._signals:
            if run_id == event.run_id:
                signal.notify()

    def close(self) -> None:
        self._closed = True
        for _, signal in self._signals:
            signal.closed = True
            signal.notify()

    def subscriber_count(self, run_id: str) -> int:
        return Counter(id for id, _ in self._signals)[run_id]

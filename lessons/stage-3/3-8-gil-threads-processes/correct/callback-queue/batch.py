from collections.abc import Callable, Sequence
from concurrent.futures import BrokenExecutor, ProcessPoolExecutor
from contextlib import AbstractContextManager
from dataclasses import dataclass
from multiprocessing import get_context
from threading import Lock


@dataclass(frozen=True)
class BatchResult[T, R]:
    index: int
    item: T
    value: R | None = None
    error: Exception | None = None


class _Batch:
    """把每项的完成通知写进固定位置，全部到齐再返回。"""

    def __init__(self, items):
        self.items = list(items)
        self.slots = [None] * len(self.items)

    def attach(self, index, future):
        def done(finished):
            error = finished.exception()
            value = None if error else finished.result()
            self.slots[index] = BatchResult(index, self.items[index], value, error)

        future.add_done_callback(done)


def _collect(pool, items, work):
    batch = _Batch(items)
    for index, item in enumerate(batch.items):
        batch.attach(index, pool.submit(work, item))
    pool.shutdown(wait=True)
    for slot in batch.slots:
        if isinstance(slot.error, BrokenExecutor):
            raise slot.error
    return batch.slots


def run_io(items, work, *, max_workers):
    """不用执行器：固定几个线程从队列里领任务。"""
    from queue import Empty, SimpleQueue
    from threading import Thread

    todo = SimpleQueue()
    for pair in enumerate(items):
        todo.put(pair)
    slots = {}

    def worker():
        while True:
            try:
                index, item = todo.get_nowait()
            except Empty:
                return
            try:
                slots[index] = BatchResult(index, item, value=work(item))
            except Exception as error:
                slots[index] = BatchResult(index, item, error=error)

    threads = [Thread(target=worker) for _ in range(min(max_workers, len(items)))]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    return [slots[index] for index in range(len(items))]


def run_cpu[T, R](
    items: Sequence[T], work: Callable[[T], R], *, max_workers: int
) -> list[BatchResult[T, R]]:
    with ProcessPoolExecutor(max_workers=max_workers, mp_context=get_context("spawn")) as pool:
        return _collect(pool, items, work)


class UsageMeter:
    def __init__(self, *, lock: AbstractContextManager[object] | None = None) -> None:
        self._lock = lock if lock is not None else Lock()
        self._total = 0

    @property
    def total(self) -> int:
        with self._lock:
            return self._total

    def add(self, amount: int) -> None:
        with self._lock:
            self._total += amount

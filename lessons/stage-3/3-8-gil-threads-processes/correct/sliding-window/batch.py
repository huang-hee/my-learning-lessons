from collections.abc import Callable, Sequence
from concurrent.futures import BrokenExecutor, ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
from multiprocessing import get_context
from threading import Lock


@dataclass(frozen=True)
class BatchResult[T, R]:
    index: int
    item: T
    value: R | None = None
    error: Exception | None = None


def _collect(pool, items, work):
    """滑动窗口：手里最多 window 个没完成的任务，完成一个再投一个。"""
    from concurrent.futures import FIRST_COMPLETED, wait

    window = pool._max_workers
    slots = {}
    waiting = {}
    upcoming = iter(enumerate(items))

    def fill():
        while len(waiting) < window:
            try:
                index, item = next(upcoming)
            except StopIteration:
                return
            waiting[pool.submit(work, item)] = (index, item)

    fill()
    while waiting:
        done, _ = wait(waiting, return_when=FIRST_COMPLETED)
        for future in done:
            index, item = waiting.pop(future)
            error = future.exception()
            if isinstance(error, BrokenExecutor):
                raise error
            slots[index] = (
                BatchResult(index, item, error=error)
                if error
                else BatchResult(index, item, value=future.result())
            )
        fill()
    return [slots[i] for i in range(len(items))]


def run_io[T, R](
    items: Sequence[T], work: Callable[[T], R], *, max_workers: int
) -> list[BatchResult[T, R]]:
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return _collect(pool, items, work)


def run_cpu[T, R](
    items: Sequence[T], work: Callable[[T], R], *, max_workers: int
) -> list[BatchResult[T, R]]:
    with ProcessPoolExecutor(max_workers=max_workers, mp_context=get_context("spawn")) as pool:
        return _collect(pool, items, work)


class UsageMeter:
    def __init__(self, *, lock=None):
        self._guard = Lock() if lock is None else lock
        self._amounts = []

    @property
    def total(self):
        with self._guard:
            return sum(self._amounts)

    def add(self, amount):
        with self._guard:
            self._amounts.append(amount)

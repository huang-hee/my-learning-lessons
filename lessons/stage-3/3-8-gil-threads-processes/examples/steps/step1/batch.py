from collections.abc import Callable, Sequence
from concurrent.futures import Executor, ThreadPoolExecutor
from contextlib import AbstractContextManager
from dataclasses import dataclass
from threading import Lock


@dataclass(frozen=True)
class BatchResult[T, R]:
    index: int
    item: T
    value: R | None = None
    error: Exception | None = None


def _run_serial[T, R](items: Sequence[T], work: Callable[[T], R]) -> list[BatchResult[T, R]]:
    results: list[BatchResult[T, R]] = []
    for index, item in enumerate(items):
        try:
            results.append(BatchResult(index, item, value=work(item)))
        except Exception as error:
            results.append(BatchResult(index, item, error=error))
    return results


# region collect
def _collect[T, R](
    pool: Executor, items: Sequence[T], work: Callable[[T], R]
) -> list[BatchResult[T, R]]:
    futures = [pool.submit(work, item) for item in items]
    results: list[BatchResult[T, R]] = []
    for index, (item, future) in enumerate(zip(items, futures, strict=True)):
        try:
            results.append(BatchResult(index, item, value=future.result()))
        except Exception as error:
            results.append(BatchResult(index, item, error=error))
    return results


# endregion collect


def run_io[T, R](
    items: Sequence[T], work: Callable[[T], R], *, max_workers: int
) -> list[BatchResult[T, R]]:
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return _collect(pool, items, work)


# region cpu
def run_cpu[T, R](
    items: Sequence[T], work: Callable[[T], R], *, max_workers: int
) -> list[BatchResult[T, R]]:
    return _run_serial(items, work)


# endregion cpu


# region meter
class UsageMeter:
    def __init__(self, *, lock: AbstractContextManager[object] | None = None) -> None:
        self._lock = lock if lock is not None else Lock()
        self._total = 0

    @property
    def total(self) -> int:
        return self._total

    def add(self, amount: int) -> None:
        self._total += amount


# endregion meter

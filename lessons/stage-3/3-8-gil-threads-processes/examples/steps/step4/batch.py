# region imports
from collections.abc import Callable, Sequence
from concurrent.futures import BrokenExecutor, Executor, ProcessPoolExecutor, ThreadPoolExecutor
from contextlib import AbstractContextManager
from dataclasses import dataclass
from multiprocessing import get_context
from threading import Lock

# endregion imports


@dataclass(frozen=True)
class BatchResult[T, R]:
    index: int
    item: T
    value: R | None = None
    error: Exception | None = None


# region collect
def _collect[T, R](
    pool: Executor, items: Sequence[T], work: Callable[[T], R]
) -> list[BatchResult[T, R]]:
    futures = [pool.submit(work, item) for item in items]
    results: list[BatchResult[T, R]] = []
    for index, (item, future) in enumerate(zip(items, futures, strict=True)):
        try:
            results.append(BatchResult(index, item, value=future.result()))
        except BrokenExecutor:
            raise  # 工作进程没了，整个池都不能再用，不是这一项的错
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
    with ProcessPoolExecutor(max_workers=max_workers, mp_context=get_context("spawn")) as pool:
        return _collect(pool, items, work)


# endregion cpu


# region meter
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


# endregion meter

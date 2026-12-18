"""在独立进程里观察进程池任务与收尾。"""

import json
from collections.abc import Callable
from itertools import count
from multiprocessing import (
    active_children,
    get_all_start_methods,
    get_start_method,
    set_start_method,
)
from os import getpid
from pathlib import Path
from traceback import extract_tb
from types import ModuleType

from lesson_kit import import_target

calls = count()
type ProcessValue = tuple[int, str, int, int]
type Work = Callable[[list[int]], ProcessValue]


def work(item: list[int]) -> ProcessValue:
    number = item[0]
    if number < 0:
        raise ValueError(f"负数输入 {number}")
    return getpid(), get_start_method(), number * number, next(calls)


def restore_work() -> Work:
    return work


class ObservedWork:
    """父进程打包任务时，记录已启动的新工作进程数。"""

    def __init__(self) -> None:
        self._existing = set(active_children())
        self.worker_counts: list[int] = []

    def __call__(self, item: list[int]) -> ProcessValue:
        return work(item)

    def __reduce__(self) -> tuple[Callable[[], Work], tuple[()]]:
        self.worker_counts.append(len(set(active_children()) - self._existing))
        return restore_work, ()


def observe(batch: ModuleType, items: list[list[int]], cap: int) -> dict[str, object]:
    observed = ObservedWork()
    results = batch.run_cpu(items, observed, max_workers=cap)
    children = [process.pid for process in active_children()]
    rows = [
        (
            result.index,
            result.item,
            result.value,
            None if result.error is None else (type(result.error).__name__, str(result.error)),
        )
        for result in results
    ]
    return {
        "children": children,
        "rows": rows,
        "peak_workers": max(observed.worker_counts, default=0),
    }


def main() -> None:
    # 即使本机默认是 spawn，也让直接依赖默认值的实现显出差别。
    if "fork" in get_all_start_methods():
        set_start_method("fork")
    batch = import_target("batch")
    try:
        one = observe(batch, [[4], [-2], [1], [4]], 1)
        two = observe(batch, [[item] for item in range(16)], 2)
    except Exception as error:
        frame = extract_tb(error.__traceback__)[-1]
        detail = f"{Path(frame.filename).name}:{frame.lineno} {type(error).__name__}: {error}"
        print(json.dumps({"failure": detail}))
        raise
    print(json.dumps({"parent_pid": getpid(), "one": one, "two": two}))


if __name__ == "__main__":
    main()

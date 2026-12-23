"""在独立进程里观察进程池：任务在哪执行、能否同时执行、收尾，以及工作进程崩溃时的表现。"""

import json
import os
import sys
from collections.abc import Callable
from concurrent.futures.process import BrokenProcessPool
from itertools import count
from multiprocessing import (
    active_children,
    get_all_start_methods,
    get_start_method,
    set_start_method,
)
from os import getpid
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from traceback import extract_tb
from types import ModuleType
from typing import Any

from lesson_kit import import_target, target_dir

CALLER = "BATCH_PROBE_CALLER"  # 环境变量：调用进程的进程号，工作进程会继承
MEET_WAIT = 10.0  # 两个任务互相等对方的上限，只在没有同时执行时才会等满
calls = count()
type ProcessValue = tuple[int, str, int, int]
type Work = Callable[[list[int]], ProcessValue]


def work(item: list[int]) -> ProcessValue:
    number = item[0]
    if number < 0:
        raise ValueError(f"负数输入 {number}")
    return getpid(), get_start_method(), number * number, next(calls)


def in_caller() -> bool:
    return str(getpid()) == os.environ[CALLER]


def meet(item: tuple[str, str, str]) -> bool:
    """放下自己的记号，再等对方的记号：两个任务同时在执行，才能都等到。"""
    folder, mine, other = item
    if in_caller():
        return False
    Path(folder, mine).touch()
    deadline = monotonic() + MEET_WAIT
    while not Path(folder, other).exists():
        if monotonic() > deadline:
            return False
        sleep(0.01)
    return True


def exit_abruptly(item: int) -> str:
    """第 1 项让工作进程直接退出，来不及抛异常；在调用进程里执行时不能真的退出。"""
    if in_caller():
        return "在调用进程里执行"
    if item == 1:
        os._exit(3)
    return "完成"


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


def describe(error: BaseException) -> str:
    """异常的类型和原文；经过学习者的代码时，带上那一行。"""
    target = target_dir().resolve()
    frames = extract_tb(error.__traceback__)
    mine = [frame for frame in frames if Path(frame.filename).resolve().is_relative_to(target)]
    text = f"{type(error).__name__}: {error}"
    if not mine:
        return text
    return f"{Path(mine[-1].filename).name} 第 {mine[-1].lineno} 行（{mine[-1].line}）抛出 {text}"


class SurpriseError(Exception):
    """某一项以意料之外的异常结束。"""


def reject_surprise(results: list[Any] | None) -> None:
    if results is None:
        raise SurpriseError("run_cpu 返回了 None，可能漏写了 return（_collect 里的也算）")
    for result in results:
        if result.error is not None and not isinstance(result.error, BaseException):
            raise SurpriseError(
                f"第 {result.index} 项的 error 是 {type(result.error).__name__}，要放异常对象本身"
            )
        if result.error is not None and not isinstance(result.error, ValueError):
            raise SurpriseError(f"第 {result.index} 项的 error 是：{describe(result.error)}")


def observe(batch: ModuleType, items: list[list[int]], cap: int) -> dict[str, object]:
    observed = ObservedWork()
    results = batch.run_cpu(items, observed, max_workers=cap)
    children = [process.pid for process in active_children()]
    reject_surprise(results)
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


def observe_meeting(batch: ModuleType) -> list[object]:
    with TemporaryDirectory(prefix="mll-3-8-") as folder:
        items = [(folder, "a", "b"), (folder, "b", "a")]
        results = batch.run_cpu(items, meet, max_workers=2)
    reject_surprise(results)
    return [result.value for result in results]


def observe_crash(batch: ModuleType) -> dict[str, object]:
    try:
        results = batch.run_cpu([0, 1, 2, 3], exit_abruptly, max_workers=1)
    except BrokenProcessPool:
        return {"outcome": "BrokenProcessPool"}
    except Exception as error:
        return {"outcome": describe(error)}
    if results is None:
        return {"outcome": "返回了 None，可能漏写了 return（_collect 里的也算）"}
    rows = [
        repr(result.value) if result.error is None else type(result.error).__name__
        for result in results
    ]
    return {"outcome": f"正常返回，各项依次是 {'、'.join(rows)}"}


def main() -> None:
    os.environ[CALLER] = str(getpid())
    # 即使本机默认是 spawn，也让直接依赖默认值的实现显出差别。
    if "fork" in get_all_start_methods():
        set_start_method("fork")
    batch = import_target("batch")
    report: dict[str, object]
    try:
        if sys.argv[1:] == ["crash"]:
            report = observe_crash(batch)
        else:
            report = {
                "parent_pid": getpid(),
                "one": observe(batch, [[4], [-2], [1], [4]], 1),
                "two": observe(batch, [[item] for item in range(16)], 2),
                "met": observe_meeting(batch),
            }
    except SurpriseError as error:
        print(json.dumps({"failure": str(error)}))
        sys.exit(1)
    except Exception as error:
        print(json.dumps({"failure": describe(error)}))
        sys.exit(1)
    print(json.dumps(report))


if __name__ == "__main__":
    main()

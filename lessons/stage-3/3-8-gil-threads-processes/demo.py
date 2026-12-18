import sys
from collections.abc import Callable, Sequence
from importlib import import_module
from os import getpid
from pathlib import Path
from typing import Protocol, cast

from lesson_demo import ADDRESSES, DOCUMENTS, count_words, fetch, timings


class Result[R](Protocol):
    @property
    def value(self) -> R | None: ...
    @property
    def error(self) -> Exception | None: ...


class Runner(Protocol):
    def __call__[T, R](
        self, items: Sequence[T], work: Callable[[T], R], *, max_workers: int
    ) -> list[Result[R]]: ...


def compare[T, R](items: Sequence[T], work: Callable[[T], R], io: Runner, cpu: Runner) -> None:
    timings(
        lambda: [work(item) for item in items],
        lambda: values(io(items, work, max_workers=2)),
        lambda: values(cpu(items, work, max_workers=2)),
    )


def values[R](results: list[Result[R]]) -> list[R]:
    output: list[R] = []
    for result in results:
        if result.error is not None:
            raise result.error
        if result.value is None:
            raise ValueError("这段示例只处理有值的任务")
        output.append(result.value)
    return output


def worker_pid(_: None) -> int:
    return getpid()


def main() -> None:
    sys.path.insert(0, str(Path.cwd()))
    batch = import_module("batch")
    run_io = cast("Runner", batch.run_io)
    run_cpu = cast("Runner", batch.run_cpu)
    print("第 1 幕：同一批地址，模拟网络等待")
    compare(ADDRESSES, fetch, run_io, run_cpu)
    print("第 2 幕：同一批文档，用 Python 循环做词频统计")
    compare(DOCUMENTS, count_words, run_io, run_cpu)
    print("第 3 幕：进程方案在哪个进程执行")
    pids = values(run_cpu([None, None], worker_pid, max_workers=2))
    print(f"所有任务都由其他进程执行：{all(pid != getpid() for pid in pids)}")


# region entry
if __name__ == "__main__":
    main()

# endregion entry

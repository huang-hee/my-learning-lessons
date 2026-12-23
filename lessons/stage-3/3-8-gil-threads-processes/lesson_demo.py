from collections.abc import Callable
from os import _exit, getpid
from time import perf_counter, sleep

# region work
ADDRESSES = ("alpha", "beta", "gamma", "delta", "epsilon", "zeta")
SMALL = tuple(("one two one " + name + " ") * 6_000 for name in ADDRESSES)  # 每份约 0.1 MB
LARGE = tuple(text * 70 for text in SMALL)  # 每份约 7 MB


def fetch(address: str) -> int:
    sleep(0.12)  # 模拟等网络，无须外网
    return len(address)


def count_words(text: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for word in text.split():
        counts[word] = counts.get(word, 0) + 1
    return counts


# endregion work


def exit_in_worker(caller_pid: int) -> str:
    """在工作进程里直接退出，模拟被系统结束；还没用进程池时不退出，免得把示例也关掉。"""
    if getpid() != caller_pid:
        _exit(1)
    return "在调用进程里执行"


def timings[R](
    run_serial: Callable[[], list[R]],
    run_threads: Callable[[], list[R]],
    run_processes: Callable[[], list[R]],
) -> None:
    started = perf_counter()
    expected = run_serial()
    print(f"串行：{perf_counter() - started:.3f} 秒")
    for label, run in (
        ("线程方案", run_threads),
        ("进程方案", run_processes),
    ):
        started = perf_counter()
        result = run()
        status = "一致" if result == expected else "不一致"
        print(f"{label}：{perf_counter() - started:.3f} 秒，结果{status}")

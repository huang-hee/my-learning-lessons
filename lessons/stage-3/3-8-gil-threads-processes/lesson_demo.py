from collections.abc import Callable
from time import perf_counter, sleep

# region work
ADDRESSES = ("alpha", "beta", "gamma", "delta", "epsilon", "zeta")
DOCUMENTS = tuple(("one two one " + name + " ") * 8_000 for name in ADDRESSES)


def fetch(address: str) -> int:
    sleep(0.12)  # 模拟等网络，无须外网
    return len(address)


def count_words(text: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for word in text.split():
        counts[word] = counts.get(word, 0) + 1
    return counts


# endregion work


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

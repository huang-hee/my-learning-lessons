"""同一批任务用串行、线程池、进程池各跑 5 次，取中位数。"""

from collections.abc import Callable
from concurrent.futures import Executor, ProcessPoolExecutor, ThreadPoolExecutor
from multiprocessing import get_context
from statistics import median
from time import perf_counter, sleep

# region jobs
WORKERS = 4  # 写死，不按 CPU 核数放大
ROUNDS = 5


def fetch(address: str) -> int:
    sleep(0.05)  # 模拟等网络
    return len(address)


def count_words(text: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for word in text.split():
        counts[word] = counts.get(word, 0) + 1
    return counts


def count_primes(limit: int) -> int:
    def is_prime(number: int) -> bool:
        return all(number % divisor for divisor in range(2, int(number**0.5) + 1))

    return sum(is_prime(number) for number in range(2, limit))


# endregion jobs


def open_threads() -> Executor:
    return ThreadPoolExecutor(max_workers=WORKERS)


def open_processes() -> Executor:
    return ProcessPoolExecutor(max_workers=WORKERS, mp_context=get_context("spawn"))


# region measure
def seconds_of(run: Callable[[], object]) -> float:
    started = perf_counter()
    run()
    return perf_counter() - started


def compare[T](label: str, items: list[T], work: Callable[[T], object]) -> None:
    def in_pool(open_pool: Callable[[], Executor]) -> None:
        with open_pool() as pool:  # 建池、传数据、关池都算进耗时
            list(pool.map(work, items))

    # 三种方式轮流跑，免得其他程序忙起来时只拖慢其中一种
    rounds = [
        (
            seconds_of(lambda: [work(item) for item in items]),
            seconds_of(lambda: in_pool(open_threads)),
            seconds_of(lambda: in_pool(open_processes)),
        )
        for _ in range(ROUNDS)
    ]
    serial, threads, processes = (median(column) for column in zip(*rounds, strict=True))
    print(f"串行 {serial:.3f}  线程池 {threads:.3f}  进程池 {processes:.3f}  {label}")


# endregion measure


def main() -> None:
    print(f"每格是 {ROUNDS} 次的中位数，单位秒；线程、进程各 {WORKERS} 个")
    print("① 等待")
    compare("8 个地址，每个等 0.05 秒", [f"/page/{number}" for number in range(8)], fetch)
    print("② 计算，输入是整份文档")
    for size, repeats in (("0.1 MB", 6_000), ("1 MB", 60_000), ("8 MB", 480_000)):
        text = "one two one alpha " * repeats
        compare(f"4 份文档，每份约 {size}", [text] * 4, count_words)
    print("③ 计算，输入只是一个数字")
    compare("4 段质数统计，每段到 16 万", [160_000] * 4, count_primes)


if __name__ == "__main__":
    main()

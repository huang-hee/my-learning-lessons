"""自定义异常从工作进程传不回来，会弄坏整个进程池；怎样写才能传回来。"""

import pickle
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context


# region errors
class LostError(Exception):
    def __init__(self, tool: str, reason: str) -> None:
        super().__init__(f"{tool} 失败：{reason}")  # args 只有拼好的这一句


class ToolError(Exception):
    def __init__(self, tool: str, reason: str) -> None:
        super().__init__(tool, reason)  # args 和 __init__ 的参数一一对应
        self.tool = tool
        self.reason = reason

    def __str__(self) -> str:
        return f"{self.tool} 失败：{self.reason}"


# endregion errors


# region work
def fail_lost(value: int) -> int:
    if value == 1:
        raise LostError("search", "超时")
    return value * 2


def fail_kept(value: int) -> int:
    if value == 1:
        raise ToolError("search", "超时")
    return value * 2


def fail_converted(value: int) -> int:
    try:
        return fail_lost(value)
    except LostError as error:  # 异常类来自别人的库，改不了，就在工作进程里换成内置异常
        raise RuntimeError(str(error)) from None


# endregion work


# region compare
def restore(error: Exception) -> None:
    try:
        print("  打包再还原：", pickle.loads(pickle.dumps(error)))
    except TypeError as reason:
        print("  打包再还原：TypeError:", reason)


def submit_four(work: Callable[[int], int]) -> None:
    with ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn")) as pool:
        futures = [pool.submit(work, value) for value in range(4)]
        for index, future in enumerate(futures):
            error = future.exception()
            print(f"  第 {index} 项：", "成功" if error is None else type(error).__name__)
            if index == 1 and isinstance(error, BrokenProcessPool):
                print("    __cause__ 的最后一行：", str(error.__cause__).split("\n")[-2])


# endregion compare


def main() -> None:
    print("① args 和 __init__ 的参数对不上")
    restore(LostError("search", "超时"))
    submit_four(fail_lost)
    print("② args 和 __init__ 的参数一一对应")
    restore(ToolError("search", "超时"))
    submit_four(fail_kept)
    print("③ 在工作函数里换成内置异常")
    submit_four(fail_converted)


if __name__ == "__main__":
    main()

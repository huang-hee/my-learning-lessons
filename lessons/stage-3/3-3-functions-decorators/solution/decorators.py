"""计时和重试装饰器。

timed 把每次调用的耗时交给 report；retry 在指定的异常发生时等一会儿再试。
时钟、等待都由调用方传入：服务里用真的 time.perf_counter、time.sleep，判题换成假的，不用真等。
只适用于普通函数（def），async def 函数要另写一版。
"""

import time
from collections.abc import Callable, Sequence
from functools import wraps
from typing import Any

# region types
type Report = Callable[[str, float], None]  # report(函数名, 耗时秒数)
type Clock = Callable[[], float]  # 返回当前时刻（秒），只用来算差值
type Sleep = Callable[[float], None]  # 等待若干秒
type Decorator = Callable[[Callable[..., Any]], Callable[..., Any]]
# endregion types


# region timed
def timed(report: Report, *, clock: Clock = time.perf_counter) -> Decorator:
    """每次调用结束（正常返回或抛出异常）时，调用 report(函数名, 耗时秒数)。"""

    def decorate(func: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(func)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            start = clock()
            try:
                return func(*args, **kwargs)
            finally:
                report(func.__name__, clock() - start)

        return wrapper

    return decorate


# endregion timed


# region retry
def retry(
    *,
    times: int,
    on: tuple[type[Exception], ...],
    delays: Sequence[float] = (),
    sleep: Sleep = time.sleep,
) -> Decorator:
    """被装饰的函数抛出 on 里的异常（含子类）时重试，最多一共调用 times 次。

    第 k 次失败后等 delays[k-1] 秒再试；delays 不够长时沿用最后一个，为空时不等。
    次数用完后抛出最后一次的异常，附注里写明共尝试了几次。其他异常立即原样抛出。
    """
    if times < 1:
        raise ValueError(f"times 至少是 1，传入的是 {times}")

    def decorate(func: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(func)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            attempt = 1  # 每次调用从 1 开始数：放在 wrapper 里，调用之间互不影响
            while True:
                try:
                    return func(*args, **kwargs)
                except on as error:
                    if attempt >= times:
                        error.add_note(f"retry：共尝试 {times} 次")
                        raise
                if delays:
                    sleep(delays[min(attempt, len(delays)) - 1])
                attempt += 1

        return wrapper

    return decorate


# endregion retry


# region make-model-caller
def make_model_caller(
    send: Callable[[str], str], *, report: Report, clock: Clock, sleep: Sleep
) -> Callable[[str], str]:
    """返回 call_model(prompt)：连接失败最多试 3 次，每次调用上报一次耗时，含重试和等待。"""

    @timed(report, clock=clock)
    @retry(times=3, on=(ConnectionError,), delays=(0.5, 1.0), sleep=sleep)
    def call_model(prompt: str) -> str:
        """把 prompt 发给模型，返回回复的文字。"""
        return send(prompt)

    return call_model


# endregion make-model-caller

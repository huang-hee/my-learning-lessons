"""3.3 的 timed 配上 ParamSpec：装饰之后签名还在。"""

# region decorators
import time
from collections.abc import Callable
from functools import wraps
from typing import Any, reveal_type


def loose(func: Callable[..., Any]) -> Callable[..., Any]:
    @wraps(func)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        return func(*args, **kwargs)

    return wrapper


def timed[**P, R](
    report: Callable[[str, float], None],
) -> Callable[[Callable[P, R]], Callable[P, R]]:
    def decorate(func: Callable[P, R]) -> Callable[P, R]:
        @wraps(func)
        def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
            start = time.perf_counter()
            try:
                return func(*args, **kwargs)
            finally:
                report(func.__name__, time.perf_counter() - start)

        return wrapper

    return decorate


# endregion decorators


# region usage
@loose
def count_loose(text: str, *, scale: int = 1) -> int:
    return len(text) * scale


@timed(lambda name, seconds: None)
def count(text: str, *, scale: int = 1) -> int:
    return len(text) * scale


reveal_type(count_loose)
reveal_type(count)
# endregion usage

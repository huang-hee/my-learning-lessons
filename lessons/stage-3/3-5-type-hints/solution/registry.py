"""给工具注册表补上静态类型，运行行为保持不变。"""

from collections.abc import Callable
from functools import wraps
from typing import Protocol, assert_never

from outcomes import Outcome


# region tool
class Tool(Protocol):
    def __call__(self, payload: str, /) -> str: ...


# endregion tool


# region registration
class Registration(Protocol):
    def __call__[T: Tool](self, tool: T, /) -> T: ...


# endregion registration


# region traced
def traced[**P, R](func: Callable[P, R], report: Callable[[str], None]) -> Callable[P, R]:
    @wraps(func)
    def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
        report(func.__name__)
        return func(*args, **kwargs)

    return wrapper


# endregion traced


# region describe
def describe(outcome: Outcome) -> str:
    if outcome["status"] == "done":
        return outcome["text"]
    if outcome["status"] == "missing":
        return f"没有名为 {outcome['name']} 的工具"
    assert_never(outcome)


# endregion describe


class ToolRegistry:
    # region register-and-call
    def __init__(self) -> None:
        self._tools: dict[str, Tool] = {}
        self._cache: dict[tuple[str, str], str] = {}

    def register(self, name: str, tool: Tool) -> None:
        self._tools[name] = tool
        # 同名工具替换后，旧的结果不能继续用。
        for key in tuple(self._cache):
            if key[0] == name:
                del self._cache[key]

    def call(self, name: str, payload: str) -> str:
        key = (name, payload)
        if key not in self._cache:
            self._cache[key] = self._tools[name](payload)
        return self._cache[key]

    # endregion register-and-call

    # region attempt
    def attempt(self, name: str, payload: str) -> Outcome:
        if name not in self._tools:
            return {"status": "missing", "name": name}
        return {"status": "done", "text": self.call(name, payload)}

    # endregion attempt

    # region registered
    def registered(self, name: str) -> Registration:
        def decorate[T: Tool](tool: T, /) -> T:
            self.register(name, tool)
            return tool

        return decorate

    # endregion registered

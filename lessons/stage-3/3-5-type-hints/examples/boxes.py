"""泛型类和类型上界：Python 3.12 起的写法。"""

from typing import Protocol


# region stack
class History[T]:
    def __init__(self) -> None:
        self._items: list[T] = []

    def push(self, item: T) -> None:
        self._items.append(item)

    def latest(self) -> T | None:
        return self._items[-1] if self._items else None


texts = History[str]()
texts.push("你好")
print(texts.latest())
# endregion stack


# region bound
class Named(Protocol):
    @property
    def name(self) -> str: ...


class Tool:
    def __init__(self, name: str, timeout: float) -> None:
        self.name = name
        self.timeout = timeout


def pick[T: Named](items: list[T], name: str) -> T | None:
    for item in items:
        if item.name == name:
            return item
    return None


tool = pick([Tool("search", 5.0), Tool("clock", 1.0)], "clock")
print(tool.timeout if tool else "没有这个工具")
# endregion bound


# region broken
def check_only() -> None:
    texts.push(42)
    pick([1, 2], "clock")


# endregion broken

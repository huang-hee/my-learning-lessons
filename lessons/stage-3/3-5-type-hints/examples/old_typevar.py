"""旧写法 TypeVar：和 boxes.py 里的 History、pick 是同一个意思。"""
# ruff: noqa: UP046, UP047

# region source
from collections.abc import Callable
from typing import Generic, ParamSpec, Protocol, TypeVar


class Named(Protocol):
    @property
    def name(self) -> str: ...


T = TypeVar("T")
NamedT = TypeVar("NamedT", bound=Named)
P = ParamSpec("P")
R = TypeVar("R")


class History(Generic[T]):
    def __init__(self) -> None:
        self._items: list[T] = []

    def push(self, item: T) -> None:
        self._items.append(item)


def pick(items: list[NamedT], name: str) -> NamedT | None:
    return next((item for item in items if item.name == name), None)


def same_signature(func: Callable[P, R]) -> Callable[P, R]:
    return func


# endregion source

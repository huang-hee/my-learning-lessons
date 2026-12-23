"""带方法和属性的 Protocol：会话存储接口，一个实现齐全，两个有问题。"""

# region protocol
from typing import Protocol


class SessionStore(Protocol):
    @property
    def name(self) -> str: ...

    def load(self, session_id: str) -> list[str]: ...

    def append(self, session_id: str, text: str) -> None: ...


# endregion protocol


# region good
class MemoryStore:  # 没有继承 SessionStore
    def __init__(self) -> None:
        self.name = "内存"
        self._messages: dict[str, list[str]] = {}

    def load(self, session_id: str) -> list[str]:
        return self._messages.get(session_id, [])

    def append(self, session_id: str, text: str) -> None:
        self._messages.setdefault(session_id, []).append(text)


def record(store: SessionStore, session_id: str, text: str) -> str:
    store.append(session_id, text)
    return f"{store.name}：{len(store.load(session_id))} 条"


print(record(MemoryStore(), "s1", "你好"))
# endregion good


# region broken
class ReadOnlyStore:  # 少了 append
    name = "只读"

    def load(self, session_id: str) -> list[str]:
        return []


class NumberStore:  # append 的 text 写成了 int
    name = "编号"

    def load(self, session_id: str) -> list[str]:
        return []

    def append(self, session_id: str, text: int) -> None:
        print(f"  存下第 {text + 1} 条")


def check_only() -> None:
    record(ReadOnlyStore(), "s1", "你好")
    record(NumberStore(), "s1", "你好")


# endregion broken

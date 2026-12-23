"""runtime_checkable 只看成员在不在，不看签名。"""

# region source
from typing import Protocol, runtime_checkable


@runtime_checkable
class Appendable(Protocol):
    def append(self, session_id: str, text: str) -> None: ...


print("字符串：", isinstance("你好", Appendable))
print("列表：", isinstance([], Appendable))

target: object = []
if isinstance(target, Appendable):
    try:
        target.append("s1", "你好")
    except TypeError as error:
        print("TypeError:", error)
# endregion source

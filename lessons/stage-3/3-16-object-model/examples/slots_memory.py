import tracemalloc
from collections.abc import Callable
from dataclasses import dataclass


# region classes
@dataclass
class Plain:
    index: int
    text: str


@dataclass(slots=True)
class Slotted:
    index: int
    text: str


# endregion classes

COUNT = 100_000
NUMBERS = list(range(COUNT))


# region measure
def per_item(make: Callable[[int], object]) -> int:
    items: list[object] = [None] * COUNT
    tracemalloc.start()
    for number in NUMBERS:
        items[number] = make(number)
    used, _ = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    return round(used / COUNT)


print("字典：", per_item(lambda number: {"index": number, "text": "片段"}), "字节")
print("普通类：", per_item(lambda number: Plain(number, "片段")), "字节")
print("slots 类：", per_item(lambda number: Slotted(number, "片段")), "字节")
# endregion measure

# region limits
chunk = Slotted(1, "片段")
for name in ("text", "txet"):
    try:
        setattr(chunk, name, "新内容")
        print(name, "写入成功")
    except AttributeError as error:
        print(name, "→", error)
# endregion limits

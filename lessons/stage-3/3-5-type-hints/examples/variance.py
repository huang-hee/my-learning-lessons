# region source
from collections.abc import Sequence


def format_all(items: Sequence[object]) -> str:
    return ", ".join(map(str, items))


def append_number(items: list[object]) -> None:
    items.append(42)


texts: list[str] = ["cat"]
print(format_all(texts))
append_number(texts)
print(texts)
# endregion source

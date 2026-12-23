"""TypeIs 两个分支都收窄，TypeGuard 只收窄为真的分支。"""

# region source
from typing import TypeGuard, TypeIs, reveal_type


def is_text(value: str | int) -> TypeIs[str]:
    return isinstance(value, str)


def is_text_list(value: list[object]) -> TypeGuard[list[str]]:
    return all(isinstance(item, str) for item in value)


def show(value: str | int, items: list[object]) -> None:
    if is_text(value):
        reveal_type(value)
    else:
        reveal_type(value)
    if is_text_list(items):
        reveal_type(items)
    else:
        reveal_type(items)


# endregion source

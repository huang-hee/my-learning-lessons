# region source
from typing import TypeIs, assert_type


def is_text(value: str | int) -> TypeIs[str]:
    return isinstance(value, str)


def render(value: str | int) -> str:
    if is_text(value):
        assert_type(value, str)
        return value.upper()
    assert_type(value, int)
    return str(value * 2)


print(render("cat"), render(4))
# endregion source

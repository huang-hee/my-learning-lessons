# region source
from typing import get_type_hints


def triple(value: int) -> int:
    return value * 3


print(get_type_hints(triple))
print(triple("2"))
# endregion source

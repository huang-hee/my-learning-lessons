"""overload：返回类型随参数变化。Self：返回调用者自己的类型。"""

# region overload
from typing import Literal, Self, overload, reveal_type


@overload
def read_reply(raw: str, *, as_lines: Literal[True]) -> list[str]: ...
@overload
def read_reply(raw: str, *, as_lines: Literal[False] = False) -> str: ...
def read_reply(raw: str, *, as_lines: bool = False) -> str | list[str]:
    return raw.splitlines() if as_lines else raw


reveal_type(read_reply("第一行\n第二行"))
reveal_type(read_reply("第一行\n第二行", as_lines=True))
# endregion overload


# region self
class Query:
    def __init__(self) -> None:
        self.parts: list[str] = []

    def where(self, part: str) -> Self:
        self.parts.append(part)
        return self


class PagedQuery(Query):
    def limit(self, count: int) -> Self:
        self.parts.append(f"limit {count}")
        return self


print(PagedQuery().where("owner = 'u1'").limit(20).parts)
# endregion self

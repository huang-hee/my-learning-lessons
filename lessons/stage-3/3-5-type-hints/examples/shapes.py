# region payload
from collections.abc import Sequence
from typing import Final, Literal, Protocol, TypedDict


class ToolCall(TypedDict):
    name: Literal["upper", "lower"]
    text: str


DEFAULT_TOOL: Final = "upper"


def prepare(text: str) -> ToolCall:
    return {"name": DEFAULT_TOOL, "text": text}


# endregion payload


# region generic
def first[T](items: Sequence[T]) -> T | None:
    return items[0] if items else None


def render_first(items: Sequence[str]) -> str:
    item = first(items)
    if item is None:
        return "（没有输入）"
    return item.upper()


# endregion generic


# region protocol
class TextTool(Protocol):
    def __call__(self, text: str, /) -> str: ...


class Upper:
    def __call__(self, text: str, /) -> str:
        return text.upper()


def invoke(tool: TextTool, text: str) -> str:
    return tool(text)


# endregion protocol


if __name__ == "__main__":
    print(prepare("seed"))
    print(render_first(("seed", "root")))
    print(render_first([]))
    print(invoke(Upper(), "leaf"))

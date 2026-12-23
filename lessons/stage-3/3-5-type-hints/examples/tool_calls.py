"""TypedDict 的可选字段，和检查器对字典字面量的检查。"""

# region optional
from typing import NotRequired, TypedDict


class ToolRequest(TypedDict):
    name: str
    text: str
    timeout: NotRequired[float]


class ToolOptions(TypedDict, total=False):
    retries: int
    cache: bool


def describe(request: ToolRequest) -> str:
    seconds = request.get("timeout", 30.0)
    return f"{request['name']} 最多等 {seconds:g} 秒"


quick: ToolRequest = {"name": "search", "text": "天气", "timeout": 5}
plain: ToolRequest = {"name": "search", "text": "天气"}
nothing: ToolOptions = {}
print(describe(quick))
print(describe(plain))
# endregion optional

# region key-error
try:
    print(plain["timeout"])
except KeyError as error:
    print("KeyError:", error)
# endregion key-error


# region broken
def check_only() -> None:
    missing: ToolRequest = {"name": "search"}
    typo: ToolRequest = {"name": "search", "text": "天气", "timeOut": 5}
    loose = {"name": "search", "text": "天气"}
    print(missing, typo, describe(loose))


# endregion broken

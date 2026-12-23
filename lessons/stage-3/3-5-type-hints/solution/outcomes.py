"""一次工具调用可能有的结果。练习里不用改这个文件。"""

from typing import Literal, TypedDict


class Done(TypedDict):
    status: Literal["done"]
    text: str


class Missing(TypedDict):
    status: Literal["missing"]
    name: str


type Outcome = Done | Missing

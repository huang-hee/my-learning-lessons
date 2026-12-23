"""「查制度，等人批准，再发送」这件事的状态和业务动作，两种实现共用。"""

from collections.abc import Callable
from typing import Literal, TypedDict

type Decision = Literal["approve", "reject"]
type Read = Callable[[str], str]  # 主题 → 制度原文
type Send = Callable[[str, str], str]  # (要发的文字, 幂等键) → 回执。同一个键只会真的发一次


# region notice
class Notice(TypedDict):
    topic: str
    policy: str | None  # 查到的制度
    decision: Decision | None
    receipt: str | None  # 发送之后的回执


# endregion notice


def new_notice(topic: str) -> Notice:
    return {"topic": topic, "policy": None, "decision": None, "receipt": None}


# region text
def notice_text(notice: Notice) -> str:
    return f"{notice['topic']}：{notice['policy']}"


# endregion text

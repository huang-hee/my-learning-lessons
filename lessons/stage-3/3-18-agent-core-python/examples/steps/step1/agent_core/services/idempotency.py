from typing import Annotated

from fastapi import Header

from agent_core.db.transaction import Database
from agent_core.store.runs import Run

# region 幂等键
IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key")]


def request_hash_of(input: str, session_id: str | None) -> str:
    """请求内容的指纹：同一个幂等键，用它判断两次请求是不是「同样的请求」。"""
    return ""


def find_idempotent_replay(
    db: Database, owner: str, key: str | None, request_hash: str
) -> Run | None:
    """同一调用方用过这个键：内容相同返回原任务（客户端超时重试时不会重复创建），
    内容不同说明客户端误用了键，返回 409。没用过时返回 None，正常创建。"""
    return None


# endregion 幂等键

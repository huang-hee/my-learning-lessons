from typing import Annotated

from fastapi import Header

from agent_core.db.transaction import Database
from agent_core.hash import sha256
from agent_core.store.events import to_json_text
from agent_core.store.runs import Run, find_run_by_idempotency_key
from agent_core.web.errors import ApiError

# region 幂等键
IdempotencyKey = Annotated[
    str | None, Header(alias="Idempotency-Key", min_length=1, max_length=255)
]
"""Idempotency-Key 请求头：没带时为 None；带了但长度不在 1～255 时，和请求体的错误一起报 400。

min_length、max_length 按码点计：Python 的 len 本来就数码点，
不像 JavaScript 的 length 数 UTF-16 码元。
"""


def request_hash_of(input: str, session_id: str | None) -> str:
    """请求内容的指纹：同一个幂等键，用它判断两次请求是不是「同样的请求」。"""
    return sha256(to_json_text([input, session_id]))


def find_idempotent_replay(
    db: Database, owner: str, key: str | None, request_hash: str
) -> Run | None:
    """同一调用方用过这个键：内容相同返回原任务（客户端超时重试时不会重复创建），
    内容不同说明客户端误用了键，返回 409。没用过时返回 None，正常创建。"""
    if key is None:
        return None
    existing = find_run_by_idempotency_key(db, owner, key)
    if existing is None:
        return None
    if existing.request_hash != request_hash:
        raise ApiError(409, "idempotency_conflict", "同一个 Idempotency-Key 已用于不同的请求内容")
    return existing


# endregion 幂等键

"""请求体和响应体的另一种写法：公开字段拆到基类里。对外的 JSON 与课程的实现相同。"""

from typing import Annotated

from fastapi import Query
from pydantic import BaseModel, ConfigDict


class TitleBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str


class Named(BaseModel):
    id: str
    title: str


class PublicSession(Named):
    created_at: str
    updated_at: str


class SessionBody(BaseModel):
    session: PublicSession


class SessionPage(BaseModel):
    sessions: list[PublicSession]
    next_cursor: str | None


PageLimit = Annotated[int, Query(ge=1, le=100)]

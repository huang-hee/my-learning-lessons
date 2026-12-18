# region models-imports
from typing import Annotated

from fastapi import Query
from pydantic import BaseModel, ConfigDict

# endregion models-imports


# region models
class TitleBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str


class PublicSession(BaseModel):
    id: str
    title: str
    created_at: str
    updated_at: str


class SessionBody(BaseModel):
    session: PublicSession


class SessionPage(BaseModel):
    sessions: list[PublicSession]
    next_cursor: str | None


PageLimit = Annotated[int, Query(ge=1, le=100)]
# endregion models

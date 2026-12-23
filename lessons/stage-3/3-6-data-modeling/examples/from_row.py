# region source
from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict, ValidationError


@dataclass
class UserRow:
    """数据库里的一行，用属性读取。"""

    id: int
    name: str
    password_hash: str


class UserBody(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


row = UserRow(id=7, name="小林", password_hash="$argon2id$…")
print(UserBody.model_validate(row).model_dump())


class NoAttributes(BaseModel):
    id: int


try:
    NoAttributes.model_validate(row)
except ValidationError as error:
    print("没开 from_attributes：", error.errors()[0]["msg"])
# endregion source

# #region imports
import json
from dataclasses import FrozenInstanceError, dataclass, field
from typing import TypedDict

from pydantic import BaseModel, ConfigDict, ValidationError

# #endregion imports


# #region record
@dataclass(frozen=True, slots=True)
class ToolContext:
    run_id: str
    errors: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        if not self.run_id:
            raise ValueError("run_id 不能为空")


class SecondsInput(TypedDict):
    seconds: int


class LooseSeconds(BaseModel):
    seconds: int


class StrictSeconds(LooseSeconds):
    model_config = ConfigDict(strict=True)


# #endregion record


# #region probe
def show() -> None:
    context = ToolContext("run_1")
    context.errors.append("等候超时")
    print("冻结对象里的列表：", context.errors, ToolContext("run_2").errors)
    field_name = "run_id"
    try:
        setattr(context, field_name, "run_2")
    except FrozenInstanceError:
        print("更换被冻结的字段：失败")

    # json.loads 的返回值取决于收到的文本。
    unchecked = ToolContext(json.loads("12"))
    print("dataclass 收到数字编号：", type(unchecked.run_id).__name__)

    # TypedDict 给静态检查器用，运行时从字典读取的仍是现有值。
    payload: dict[str, object] = {"seconds": "12"}
    print("读取普通字典：", type(payload["seconds"]).__name__)
    print("宽松模式：", LooseSeconds.model_validate(payload).seconds)
    try:
        StrictSeconds.model_validate(payload)
    except ValidationError as error:
        print("严格模式：", error.errors()[0]["msg"])

    try:
        ToolContext("")
    except ValueError as error:
        print("__post_init__：", error)


# #endregion probe


if __name__ == "__main__":
    show()

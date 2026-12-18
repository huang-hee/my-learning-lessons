from typing import Annotated, ClassVar

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, ValidationError


# #region models
class ToolArguments(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)


def integral_float_to_int(value: object) -> object:
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


class CalculatorArguments(ToolArguments):
    expression: Annotated[
        str,
        Field(
            description="只含数字、小数点、+ - * /、括号和空格",
            min_length=1,
            max_length=200,
            pattern=r"^[0-9+\-*/(). ]+$",
        ),
    ]


class SaveNoteArguments(ToolArguments):
    title: Annotated[str, Field(min_length=1, max_length=100, description="笔记标题")]
    content: Annotated[str, Field(min_length=1, max_length=2000, description="笔记内容")]


class SlowTaskArguments(ToolArguments):
    seconds: Annotated[
        int,
        Field(ge=1, le=60, description="等待秒数"),
        BeforeValidator(integral_float_to_int),
    ]


# #endregion models


# #region registry
TOOL_MODELS: dict[str, tuple[str, type[ToolArguments]]] = {
    "calculator": ("计算四则运算表达式", CalculatorArguments),
    "save_note": ("保存一条笔记，执行前需要用户确认", SaveNoteArguments),
    "slow_task": ("等待指定秒数后完成", SlowTaskArguments),
}
# #endregion registry


def parse_tool_call(name: str, raw_arguments: str) -> ToolArguments | str:
    tool = TOOL_MODELS.get(name)
    if tool is None:
        return f"未知工具：{name}"
    _, model = tool
    try:
        return model.model_validate_json(raw_arguments)
    except ValidationError:
        return "参数不合法"


def tool_definitions() -> list[dict[str, object]]:
    return []


class ToolCallLog:
    _default_errors: ClassVar[list[str]] = []

    def __init__(self, tool_name: str) -> None:
        self.tool_name = tool_name
        self.errors = self._default_errors

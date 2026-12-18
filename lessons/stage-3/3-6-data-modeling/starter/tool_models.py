from typing import ClassVar

from pydantic import BaseModel, ValidationError


# #region models
class ToolArguments(BaseModel):
    pass


class CalculatorArguments(ToolArguments):
    expression: str


class SaveNoteArguments(ToolArguments):
    title: str
    content: str


class SlowTaskArguments(ToolArguments):
    seconds: int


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

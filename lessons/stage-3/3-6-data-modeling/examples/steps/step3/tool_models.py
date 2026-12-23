# #region imports
import json
from dataclasses import dataclass, field
from typing import Annotated

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, ValidationError

# #endregion imports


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


TOOL_MODELS: dict[str, tuple[str, type[ToolArguments]]] = {
    "calculator": ("计算四则运算表达式", CalculatorArguments),
    "save_note": ("保存一条笔记，执行前需要用户确认", SaveNoteArguments),
    "slow_task": ("等待指定秒数后完成", SlowTaskArguments),
}


# #region parse
def reject_constant(token: str) -> object:
    raise ValueError(f"JSON 不支持 {token}")


def parse_tool_call(name: str, raw_arguments: str) -> ToolArguments | str:
    tool = TOOL_MODELS.get(name)
    if tool is None:
        return f"未知工具：{name}"
    _, model = tool
    try:
        value: object = json.loads(raw_arguments, parse_constant=reject_constant)
        # 拒绝 JSON 转义解码后无法编码成 UTF-8 的孤立代理码点。
        json.dumps(value, ensure_ascii=False).encode("utf-8")
    except (ValueError, RecursionError):
        return "参数必须是合法的 JSON 对象"
    if not isinstance(value, dict):
        return "参数必须是合法的 JSON 对象"

    try:
        return model.model_validate(value)
    except ValidationError as error:
        details = []
        for issue in error.errors(include_url=False, include_input=False):
            path = ".".join(map(str, issue["loc"]))
            field_name = json.dumps(path, ensure_ascii=False) if path else "参数对象"
            details.append(f"{field_name}：{issue['msg']}")
        return "参数不合法：\n" + "\n".join(details)


# #endregion parse


# #region schema
def tool_definitions() -> list[dict[str, object]]:
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": model.model_json_schema(),
            },
        }
        for name, (description, model) in TOOL_MODELS.items()
    ]


# #endregion schema


# #region log
@dataclass(slots=True)
class ToolCallLog:
    tool_name: str
    errors: list[str] = field(default_factory=list)


# #endregion log

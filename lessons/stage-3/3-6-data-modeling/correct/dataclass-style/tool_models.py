"""参数用 Pydantic 的 dataclass 声明，校验和 Schema 都交给 TypeAdapter。"""

import json
from typing import Annotated, Any

from pydantic import BeforeValidator, ConfigDict, Field, TypeAdapter, ValidationError
from pydantic.dataclasses import dataclass

# 整个 dataclass 开严格模式时，validate_python 只收它的实例，不收字典，所以严格写在字段上
CLOSED = ConfigDict(extra="forbid")


def whole(value: Any) -> Any:
    return int(value) if type(value) is float and value == int(value) else value


@dataclass(frozen=True, config=CLOSED)
class CalculatorArguments:
    expression: str = Field(
        strict=True,
        description="四则运算",
        min_length=1,
        max_length=200,
        pattern=r"^[0-9+\-*/(). ]+$",
    )


@dataclass(frozen=True, config=CLOSED)
class SaveNoteArguments:
    title: str = Field(strict=True, description="标题", min_length=1, max_length=100)
    content: str = Field(strict=True, description="正文", min_length=1, max_length=2000)


@dataclass(frozen=True, config=CLOSED)
class SlowTaskArguments:
    seconds: Annotated[int, BeforeValidator(whole)] = Field(
        strict=True, description="秒数", ge=1, le=60
    )


TOOL_MODELS: dict[str, tuple[str, Any]] = {
    "calculator": ("计算四则运算表达式", CalculatorArguments),
    "save_note": ("保存一条笔记，执行前需要用户确认", SaveNoteArguments),
    "slow_task": ("等待指定秒数后完成", SlowTaskArguments),
}


def not_json(token: str) -> Any:
    raise ValueError(token)


def parse_tool_call(name: str, raw_arguments: str) -> Any:
    if name not in TOOL_MODELS:
        return f"没有叫 {name} 的工具，请从工具列表里选"
    try:
        value = json.loads(raw_arguments, parse_constant=not_json)
        repr(value).encode()
        json.dumps(value, ensure_ascii=False).encode()
    except ValueError:
        return "JSON 写错了"
    if type(value) is not dict:
        return "JSON 最外层要是对象"
    try:
        return TypeAdapter(TOOL_MODELS[name][1]).validate_python(value)
    except ValidationError as error:
        lines = [f"- {issue['loc'][-1]} 有问题，{issue['msg']}" for issue in error.errors()]
        return "请修改这些字段：\n" + "\n".join(lines)


def tool_definitions() -> list[dict[str, Any]]:
    result = []
    for name in TOOL_MODELS:
        description, model = TOOL_MODELS[name]
        schema = TypeAdapter(model).json_schema()
        schema.pop("title", None)
        function = {"name": name, "description": description, "parameters": schema}
        result.append({"type": "function", "function": function})
    return result


class ToolCallLog:
    def __init__(self, tool_name: str, errors: list[str] | None = None) -> None:
        self.tool_name = tool_name
        self.errors = [] if errors is None else errors

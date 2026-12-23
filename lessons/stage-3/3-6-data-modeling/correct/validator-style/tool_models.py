"""每个模型各写各的配置，规则放在 field_validator 里，错误说明换成中文。"""

import json
from dataclasses import dataclass, field
from typing import Any, ClassVar

from pydantic import BaseModel, Field, StrictStr, ValidationError, field_validator


class CalculatorArguments(BaseModel, extra="forbid", frozen=True):
    expression: StrictStr = Field(
        min_length=1,
        max_length=200,
        pattern=r"^[-0-9+*/(). ]*$",
        description="算式",
        examples=["1+2"],
    )


class SaveNoteArguments(BaseModel, extra="forbid", frozen=True):
    title: StrictStr = Field(min_length=1, max_length=100, description="标题")
    content: StrictStr = Field(min_length=1, max_length=2000, description="正文")


class SlowTaskArguments(BaseModel, extra="forbid", frozen=True):
    seconds: int = Field(ge=1, le=60, strict=True, description="秒数")

    @field_validator("seconds", mode="before")
    @classmethod
    def accept_whole_float(cls, value: Any) -> Any:
        if isinstance(value, float) and value.is_integer():
            return int(value)
        return value


TOOL_MODELS: dict[str, tuple[str, type[BaseModel]]] = {
    "calculator": ("计算四则运算表达式", CalculatorArguments),
    "save_note": ("保存一条笔记，执行前需要用户确认", SaveNoteArguments),
    "slow_task": ("等待指定秒数后完成", SlowTaskArguments),
}

REASONS = {
    "missing": "缺少这个字段",
    "extra_forbidden": "没有这个字段，删掉它",
    "string_type": "要写成字符串",
    "string_pattern_mismatch": "含有不允许的字符",
}


def parse_tool_call(name: str, raw_arguments: str) -> BaseModel | str:
    if name not in TOOL_MODELS:
        return f"未知工具 {name!r}"
    try:
        value = json.loads(raw_arguments)
        json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        assert isinstance(value, dict)
    except (ValueError, AssertionError):
        return "arguments 不是合法的 JSON 对象"
    try:
        return TOOL_MODELS[name][1].model_validate(value)
    except ValidationError as error:
        return "；".join(
            f"{issue['loc'][0]} {REASONS.get(issue['type'], '取值不符合要求')}"
            for issue in error.errors()
        )


def tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": model.model_json_schema(),
                "strict": False,
            },
        }
        for name, (description, model) in sorted(TOOL_MODELS.items())
    ]


@dataclass
class ToolCallLog:
    created: ClassVar[int] = 0
    tool_name: str
    errors: list[str] = field(default_factory=list)
    retries: int = 0

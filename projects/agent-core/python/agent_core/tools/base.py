from abc import ABC, abstractmethod
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import ClassVar

from pydantic import BaseModel, BeforeValidator, ConfigDict, ValidationError

from agent_core.db.transaction import Database


@dataclass(frozen=True, slots=True)
class ToolContext:
    owner: str
    run_id: str


@dataclass(frozen=True, slots=True)
class ToolOutput:
    result: dict[str, object]
    """工具结果，写进 tool.completed 事件并交给模型。"""
    persist: Callable[[Database], None] | None = None
    """工具要写入数据库的内容。

    工具自己不写库，交给执行器和 tool.completed 放在同一个事务里：分开写的话，
    中间有一次 await，任务在这时被取消，会留下「笔记已保存、任务里却没有记录」。
    """


class ToolError(Exception):
    """工具自身执行出错（如除以零），任务继续，错误作为工具结果交给模型。"""


class ToolArguments(BaseModel):
    """工具参数模型的基类，校验规则对齐 JSON Schema，而不是 Pydantic 的默认习惯。

    - extra="forbid"：多出来的字段也算不合法，对应 additionalProperties: false。
    - strict=True：Pydantic 默认会把 "12" 转成 12、把 true 转成 1，JSON Schema 不会。
    """

    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


def _integral_float_to_int(value: object) -> object:
    # JSON Schema 认为 1.0 也是整数，严格模式的 int 却会拒绝它；bool 不是 float，不受影响
    return int(value) if isinstance(value, float) and value.is_integer() else value


ACCEPT_INTEGRAL_FLOAT = BeforeValidator(_integral_float_to_int)
"""放在 int 字段的 Annotated 最后，让它和 JSON Schema 的 integer 一致：
接受 3 和 3.0，拒绝 3.5、"3"、true。

要放在 Field(ge=…, le=…) 之后：放在前面时，Pydantic 生成的 JSON Schema 里范围会变成 ge、le，
而不是 minimum、maximum。"""


class Tool[Args: ToolArguments](ABC):
    """一个内置工具：参数用 Pydantic 模型声明，发给模型的 JSON Schema 也从它生成，只有一份定义。"""

    name: ClassVar[str]
    description: ClassVar[str]
    needs_approval: ClassVar[bool] = False
    arguments: type[Args]

    def parameters(self) -> dict[str, object]:
        """放进模型请求 tools[].function.parameters 的 JSON Schema。

        去掉 Pydantic 自动加的 title：规格要求原样使用 tools.schema.json 里的定义，里面没有 title。
        """
        return without_titles(self.arguments.model_json_schema())

    def validate(self, args: Mapping[str, object]) -> list[str]:
        """返回不合法的字段名；为空表示参数合法。"""
        try:
            self.arguments.model_validate(args)
        except ValidationError as error:
            return sorted({str(item["loc"][0]) for item in error.errors() if item["loc"]})
        return []

    async def execute(self, args: Mapping[str, object], context: ToolContext) -> ToolOutput:
        return await self.run(self.arguments.model_validate(args), context)

    @abstractmethod
    async def run(self, args: Args, context: ToolContext) -> ToolOutput:
        """执行工具。耗时的工具要在 await 处响应取消，尽快停下。"""


def without_titles(schema: dict[str, object]) -> dict[str, object]:
    cleaned: dict[str, object] = {}
    for key, value in schema.items():
        if key == "title" and isinstance(value, str):
            continue
        cleaned[key] = without_titles(value) if isinstance(value, dict) else value
    return cleaned

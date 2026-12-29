"""各份契约共用的部分：模型的基类、整数、时间、名字和编号的格式、绑定、条件。

资产正文（定义、计划、清单、规则、智能体定义）继承 Asset，不认识的字段报错；
事件和协议消息继承 Message，不认识的字段忽略。写出一律用 to_json()：
直接用 model_dump_json() 会把没写的可选字段写成 null。
"""

import json
import math
import re
from datetime import UTC, datetime
from typing import Annotated, Any, Literal, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    JsonValue,
    PlainSerializer,
    StringConstraints,
    model_validator,
)

MAX_INTEGER = 2**53 - 1


class _Contract(BaseModel):
    def to_json(self) -> str:
        """写成 JSON。没有写过的可选字段不写。

        NaN、无穷大、超出双精度范围的整数和落单的代理项写不出来，抛 ValueError。
        """
        # model_dump_json() 会把 NaN 和无穷大悄悄写成 null。造好之后再改的自由值没有查过，写之前补查
        data = _check_finite(self.model_dump(mode="json", exclude_unset=True))
        text = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        text.encode()
        return text


class Asset(_Contract):
    model_config = ConfigDict(strict=True, extra="forbid")


class Message(_Contract):
    model_config = ConfigDict(strict=True, extra="ignore")


def _reject_null(value: Any) -> Any:
    if value is None:
        raise ValueError("不能是 null，没有就不写")
    return value


# 可以不写的字段。不写时读到的是 None，写成 null 不收
type Omissible[T] = Annotated[T | None, BeforeValidator(_reject_null)]

# region 整数、时间、自由值

Integer = Annotated[int, Field(ge=-MAX_INTEGER, le=MAX_INTEGER)]
Count = Annotated[int, Field(ge=0, le=MAX_INTEGER)]
Version = Annotated[int, Field(ge=1, le=MAX_INTEGER)]
# 只能是 1。Literal[1] 会收下 1.0 和 true
One = Annotated[int, Field(ge=1, le=1)]


def _require_true(value: bool) -> bool:
    if not value:
        raise ValueError("只能是 true，不成立就不写")
    return value


# 只能是 true。Literal[True] 会收下 1
Yes = Annotated[bool, AfterValidator(_require_true)]

TIMESTAMP = re.compile(r"\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z", re.ASCII)


def parse_time(text: str) -> datetime:
    """只收契约的格式：UTC，固定三位毫秒，以 Z 结尾。"""
    if not TIMESTAMP.fullmatch(text):
        raise ValueError("时间要是 2026-01-05T08:00:00.000Z 这样的格式")
    return datetime.fromisoformat(text)


def format_time(time: datetime) -> str:
    if time.tzinfo is None:
        raise ValueError("时间要带时区")
    return time.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


Timestamp = Annotated[
    datetime,
    BeforeValidator(lambda value: parse_time(value) if isinstance(value, str) else value),
    PlainSerializer(format_time, return_type=str),
]


def _check_literal(value: JsonValue) -> JsonValue:
    """资产正文里的数字只能是整数。"""
    match value:
        case float():
            raise ValueError(f"{value} 不是整数")
        case int() if abs(value) > MAX_INTEGER:
            raise ValueError(f"{value} 超出了整数的范围")
        case list():
            for item in value:
                _check_literal(item)
        case dict():
            for item in value.values():
                _check_literal(item)
    return value


# 资产正文里的任意 JSON
LiteralValue = Annotated[JsonValue, AfterValidator(_check_literal)]
Params = dict[str, LiteralValue]


def _check_finite[T: JsonValue](root: T) -> T:
    """自由值里的数要在双精度的范围内。套多深没有上限，所以不用递归。"""
    pending: list[JsonValue] = [root]
    for value in pending:
        match value:
            case int() | float():
                try:
                    finite = math.isfinite(value)
                except OverflowError:
                    finite = False
                if not finite:
                    raise ValueError("数字超出了双精度浮点数的范围")
            case list():
                pending.extend(value)
            case dict():
                pending.extend(value.values())
    return root


# 内容不由契约规定，可以有小数和 null
FreeValue = Annotated[JsonValue, AfterValidator(_check_finite)]
FreeObject = Annotated[dict[str, JsonValue], AfterValidator(_check_finite)]

# endregion

# region 名字和编号的格式

_SEGMENT = r"[a-z][a-z0-9_]{0,31}(\[(0|[1-9][0-9]*)\])?"
_FIELDS = r"(\.([A-Za-z_][A-Za-z0-9_]*|0|[1-9][0-9]*))*"

PATTERNS = {
    "Hash": r"^sha256:[0-9a-f]{64}$",
    "BlobRef": r"^blob:sha256:[0-9a-f]{64}$",
    "RunId": r"^run_[A-Za-z0-9_-]{1,124}$",
    "TaskId": r"^task_[A-Za-z0-9_-]{1,123}$",
    "ExecutorId": r"^exe_[A-Za-z0-9_-]{1,60}$",
    "TimerId": r"^tmr_[A-Za-z0-9_-]{1,124}$",
    "AssetName": r"^[a-z][a-z0-9-]{0,62}$",
    "PluginName": r"^[a-z][a-z0-9-]{0,31}$",
    "SemVer": r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$",
    "IdempotencyKey": rf"^run_[A-Za-z0-9_-]{{1,124}}:{_SEGMENT}(/{_SEGMENT})*$",
    "NodeId": r"^[a-z][a-z0-9_]{0,31}$",
    "NodeType": r"^[a-z][a-z0-9-]{0,31}/[a-z][a-z0-9_]{0,31}$",
    "NodePath": rf"^{_SEGMENT}(/{_SEGMENT})*$",
    "FieldName": r"^[a-z][A-Za-z0-9_]{0,31}$",
    "ToolName": (
        r"^((builtin|local)/[a-z][a-z0-9_]{0,31}"
        r"|wasm/[a-z][a-z0-9-]{0,31}/[a-z][a-z0-9_]{0,31}"
        r"|mcp/[a-z][a-z0-9-]{0,31}/[A-Za-z0-9_.-]{1,64})$"
    ),
    "TaskKind": r"^[a-z][a-z0-9-]{0,31}(/[A-Za-z0-9_.-]{1,64})+$",
    "ToolSelector": (r"^[a-z][a-z0-9-]{0,31}(/[A-Za-z0-9_.-]{1,64})*/([A-Za-z0-9_.-]{1,64}|\*)$"),
    "RefPath": (
        r"^(inputs|nodes\.[a-z][a-z0-9_]{0,31}\.(output|error)|item|index"
        rf"|vars\.[A-Za-z_][A-Za-z0-9_]*){_FIELDS}$"
    ),
    "ArgsPath": rf"^args{_FIELDS}$",
}


def _pattern(name: str) -> StringConstraints:
    return StringConstraints(pattern=PATTERNS[name])


Hash = Annotated[str, _pattern("Hash")]
BlobRef = Annotated[str, _pattern("BlobRef")]
RunId = Annotated[str, _pattern("RunId")]
TaskId = Annotated[str, _pattern("TaskId")]
ExecutorId = Annotated[str, _pattern("ExecutorId")]
TimerId = Annotated[str, _pattern("TimerId")]
AssetName = Annotated[str, _pattern("AssetName")]
PluginName = Annotated[str, _pattern("PluginName")]
SemVer = Annotated[str, _pattern("SemVer")]
IdempotencyKey = Annotated[str, _pattern("IdempotencyKey")]
NodeId = Annotated[str, _pattern("NodeId")]
PortName = NodeId
NodeType = Annotated[str, _pattern("NodeType")]
NodePath = Annotated[str, _pattern("NodePath")]
FieldName = Annotated[str, _pattern("FieldName")]
TaskKind = Annotated[str, _pattern("TaskKind")]
ToolSelector = Annotated[str, _pattern("ToolSelector")]
CallId = Annotated[str, StringConstraints(pattern=r"^call_[A-Za-z0-9_-]+$")]
MessageId = Annotated[str, StringConstraints(pattern=r"^msg_[A-Za-z0-9_-]+$")]
Traceparent = Annotated[
    str, StringConstraints(pattern=r"^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$")
]

NonEmpty = Annotated[str, StringConstraints(min_length=1)]
Title = Annotated[str, StringConstraints(min_length=1, max_length=80)]
Description = Annotated[str, StringConstraints(max_length=2000)]

Scope = Literal["global", "workspace", "agent"]

# endregion


def unique[T](items: list[T]) -> list[T]:
    if any(item in items[:index] for index, item in enumerate(items)):
        raise ValueError("有重复的项")
    return items


class TypeDescriptor(Asset):
    """契约自己的类型描述，不是 JSON Schema。"""

    type: Literal["string", "integer", "boolean", "object", "array", "any"]
    properties: Omissible[dict[str, "TypeDescriptor"]] = None
    required: Omissible[Annotated[list[str], AfterValidator(unique)]] = None
    items: Omissible["TypeDescriptor"] = None
    enum: Omissible[Annotated[list[LiteralValue], Field(min_length=1)]] = None
    # 写了 null 和没写都读成 None，用 "default" in model_fields_set 区分
    default: LiteralValue = None
    minimum: Omissible[Integer] = None
    maximum: Omissible[Integer] = None
    minLength: Omissible[Count] = None
    maxLength: Omissible[Count] = None
    title: Omissible[str] = None
    description: Omissible[str] = None


def _require_object(descriptor: TypeDescriptor) -> TypeDescriptor:
    if descriptor.type != "object":
        raise ValueError("顶层要是 object")
    return descriptor


ObjectDescriptor = Annotated[TypeDescriptor, AfterValidator(_require_object)]

# region 绑定和条件

_REF_PATH = re.compile(PATTERNS["RefPath"])
_ARGS_PATH = re.compile(PATTERNS["ArgsPath"])


class Operand(Asset):
    """字面值、引用、模板三种之一。能引用哪些来源要看用在哪里，由外面的模型查。"""

    # value、default 写了 null 和没写都读成 None，用 model_fields_set 区分
    value: LiteralValue = None
    ref: Omissible[str] = None
    default: LiteralValue = None
    template: Omissible[str] = None

    @model_validator(mode="after")
    def _check_form(self) -> Self:
        if len(self.model_fields_set & {"value", "ref", "template"}) != 1:
            raise ValueError("value、ref、template 要恰好写一个")
        if "default" in self.model_fields_set and self.ref is None:
            raise ValueError("default 只能和 ref 一起写")
        return self

    def check_refs(self, refs: re.Pattern[str]) -> None:
        if self.ref is not None and not refs.fullmatch(self.ref):
            raise ValueError(f"引用路径 {self.ref!r} 不合规")
        # 从 {{ 到它后面最近的 }} 是一处占位，去掉两端的空格后要是一条引用路径
        rest = self.template or ""
        while "{{" in rest:
            path, closed, rest = rest.partition("{{")[2].partition("}}")
            if not closed:
                raise ValueError("模板里的 {{ 后面没有 }}")
            if not refs.fullmatch(path.strip(" ")):
                raise ValueError(f"模板里的 {path!r} 不是引用路径")


class Binding(Operand):
    @model_validator(mode="after")
    def _check_refs(self) -> Self:
        self.check_refs(_REF_PATH)
        return self


Bindings = dict[FieldName, Binding]

MAX_CONDITION_DEPTH = 8


class Condition(Asset):
    """比较（left、op、right）、all、any、not 四种之一。

    分支和循环的条件引用的来源和绑定相同，守卫规则的只有 args，两种不能混着写。
    not 是 Python 的关键字，读 not_；自己组装时写 Condition.model_validate({"not": …})。
    """

    model_config = ConfigDict(serialize_by_alias=True)

    left: Omissible[Operand] = None
    op: Omissible[
        Literal[
            "eq", "ne", "gt", "ge", "lt", "le", "contains", "startsWith", "in", "exists", "empty"
        ]
    ] = None
    right: Omissible[Operand] = None
    all: Omissible[Annotated[list["Condition"], Field(min_length=1, max_length=16)]] = None
    any: Omissible[Annotated[list["Condition"], Field(min_length=1, max_length=16)]] = None
    not_: Omissible["Condition"] = Field(default=None, alias="not")

    @model_validator(mode="after")
    def _check_whole(self) -> Self:
        self._check_form()
        if self.depth() > MAX_CONDITION_DEPTH:
            raise ValueError(f"条件最多套 {MAX_CONDITION_DEPTH} 层")
        try:
            self.check_refs(_ARGS_PATH)
        except ValueError:
            self.check_refs(_REF_PATH)
        return self

    def _check_form(self) -> None:
        written = self.model_fields_set
        compares = bool(written & {"left", "op", "right"})
        if compares + len(written & {"all", "any", "not_"}) != 1:
            raise ValueError("条件要恰好是比较、all、any、not 里的一种")
        if not compares:
            return
        if self.left is None or self.op is None:
            raise ValueError("比较要写 left 和 op")
        if self.op not in ("exists", "empty"):
            if self.right is None:
                raise ValueError(f"{self.op} 要写 right")
        elif self.left.model_fields_set != {"ref"} or self.right is not None:
            raise ValueError(f"{self.op} 的左边要是不带 default 的引用，不写 right")

    def inner(self) -> list["Condition"]:
        return [*(self.all or []), *(self.any or []), *([self.not_] if self.not_ else [])]

    def depth(self) -> int:
        return 1 + max((item.depth() for item in self.inner()), default=0)

    def check_refs(self, refs: re.Pattern[str]) -> None:
        for operand in (self.left, self.right):
            if operand is not None:
                operand.check_refs(refs)
        for item in self.inner():
            item.check_refs(refs)


def _check_guard(condition: Condition) -> Condition:
    condition.check_refs(_ARGS_PATH)
    return condition


# 守卫规则的条件：引用的来源只有 args
GuardCondition = Annotated[Condition, AfterValidator(_check_guard)]

# endregion

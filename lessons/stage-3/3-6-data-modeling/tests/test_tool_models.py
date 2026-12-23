import json
import re
from functools import partial
from types import ModuleType
from typing import Any
from uuid import uuid4

from lesson_kit import assert_equal, assert_raises, call_within, explain
from pydantic import BaseModel, ConfigDict, Field, ValidationError


def parse(tool_models: ModuleType, name: str, raw: str) -> object:
    result: object = call_within(lambda: tool_models.parse_tool_call(name, raw), seconds=2)
    if result is None:
        raise AssertionError(
            explain(
                f"parse_tool_call({name!r}, {raw[:100]!r}) 没有返回值，是不是有分支忘了 return",
                expected="参数对象，或一段错误说明",
                actual="None",
            )
        )
    return result


def error_text(result: object, note: str) -> str:
    if isinstance(result, str) and result.strip():
        return result
    raise AssertionError(explain(note, expected="可交给模型的非空错误文字", actual=result))


def test_valid_arguments(tool_models: ModuleType) -> None:
    """三个工具都能把合法 JSON 转成参数对象"""
    samples: list[tuple[str, str, dict[str, str | int]]] = [
        ("calculator", '{"expression":"(1 + 2) / 3"}', {"expression": "(1 + 2) / 3"}),
        (
            "save_note",
            '{"title":"会议","content":"确定议程"}',
            {"title": "会议", "content": "确定议程"},
        ),
        (
            "save_note",
            r'{"title":"标题","content":"\ud83d\ude03"}',
            {"title": "标题", "content": "😃"},
        ),
        ("slow_task", '{"seconds":1}', {"seconds": 1}),
        ("slow_task", '{"seconds":60}', {"seconds": 60}),
        ("slow_task", '{"seconds":12.0}', {"seconds": 12}),
        ("calculator", json.dumps({"expression": "1" * 200}), {"expression": "1" * 200}),
        (
            "save_note",
            json.dumps({"title": "记", "content": "文"}),
            {"title": "记", "content": "文"},
        ),
    ]
    for name, raw, expected in samples:
        result = parse(tool_models, name, raw)
        assert_equal(
            f"{name} 收到合法参数，要返回对应的参数对象",
            expected=expected,
            actual={field: getattr(result, field, None) for field in expected},
        )
        if name == "slow_task":
            assert_equal(
                "合法的整数值要交给工具一个 Python int",
                expected=int,
                actual=type(getattr(result, "seconds", None)),
            )


def test_rejects(tool_models: ModuleType) -> None:
    """拒绝类型不符和超出范围的参数，数字字符串和布尔值不能代替整数"""
    for name, raw in [
        ("slow_task", '{"seconds":"12"}'),
        ("slow_task", '{"seconds":true}'),
        ("slow_task", '{"seconds":12.5}'),
        ("slow_task", '{"seconds":null}'),
        ("save_note", '{"title":42,"content":"可以"}'),
        ("calculator", '{"expression":["2+3"]}'),
    ]:
        error_text(parse(tool_models, name, raw), f"{name} 收到 {raw}，字段类型不符，应该返回错误")

    samples: list[tuple[str, str, str | int | float, str]] = [
        ("slow_task", "seconds", 0, "等待秒数须为 1～60"),
        ("slow_task", "seconds", 61.0, "等待秒数须为 1～60"),
        ("calculator", "expression", "", "表达式长度须为 1～200"),
        ("calculator", "expression", "1" * 201, "表达式长度须为 1～200"),
        ("calculator", "expression", "1x2", "表达式含不允许的字符"),
        ("calculator", "expression", "1+2\n", "表达式不允许换行"),
        ("save_note", "title", "", "标题长度须为 1～100"),
        ("save_note", "title", "笔" * 101, "标题长度须为 1～100"),
        ("save_note", "content", "", "正文长度须为 1～2000"),
        ("save_note", "content", "文" * 2001, "正文长度须为 1～2000"),
    ]
    for name, field, value, rule in samples:
        fields: dict[str, str | int | float] = (
            {"title": "笔记", "content": "可以"} if name == "save_note" else {}
        )
        raw = json.dumps({**fields, field: value}, ensure_ascii=False)
        value_detail = repr(value)
        if isinstance(value, str) and len(value) > 20:
            value_detail = f"长度为 {len(value)} 的字符串"
        error_text(parse(tool_models, name, raw), f"{name}.{field} 收到 {value_detail}，{rule}")


def test_immutable_arguments(tool_models: ModuleType) -> None:
    """校验成功后不能重新给参数字段赋值"""
    for name, raw, field, changed in [
        ("calculator", '{"expression":"1+2"}', "expression", "3+4"),
        ("save_note", '{"title":"标题","content":"正文"}', "title", "改过"),
        ("slow_task", '{"seconds":1}', "seconds", 2),
    ]:
        result = parse(tool_models, name, raw)
        assert_equal(
            f"{name} 参数合法，应先拿到可供工具使用的字段",
            expected=True,
            actual=hasattr(result, field),
        )
        before = getattr(result, field)
        assert_raises(
            (TypeError, AttributeError, ValueError, ValidationError),
            partial(setattr, result, field, changed),
            seconds=2,
            note=f"工具拿到已校验的 {field} 后，重新赋值应该失败",
        )
        assert_equal(f"失败的赋值不能改变 {field}", expected=before, actual=getattr(result, field))


def test_bad_calls(tool_models: ModuleType) -> None:
    """工具名未注册、JSON 有误或顶层不是对象时，说明各自的原因"""
    missing = f"missing_{uuid4().hex[:6]}"
    error = error_text(parse(tool_models, missing, "{}"), "未注册的工具名不能交给任何一个参数模型")
    if "工具" not in error or missing not in error:
        raise AssertionError(
            explain(
                f"调用没有登记的 {missing} 时，模型要看得出是工具名写错了",
                expected=f"说明里有「工具」两个字和 {missing}",
                actual=error,
            )
        )
    samples = [
        ("slow_task", '{"seconds":'),
        ("slow_task", "[]"),
        ("slow_task", "null"),
        ("slow_task", '{"seconds":NaN}'),
        ("slow_task", '{"seconds":Infinity}'),
        ("save_note", r'{"title":"\ud800","content":"正文"}'),
        ("calculator", r'{"expression":"1","\ud800":false}'),
    ]
    for name, raw in samples:
        error = error_text(parse(tool_models, name, raw), f"参数 {raw} 不是合法 JSON 对象")
        assert_equal(
            f"收到 {raw} 时，要提示修改原始 JSON，避免当成普通字段错误",
            expected="JSON 对象错误",
            actual="JSON 对象错误" if "JSON" in error else error,
        )


def test_error_fields(tool_models: ModuleType) -> None:
    """一次报出缺失、类型错误和多余的字段，去掉库的内部信息"""
    error = error_text(
        parse(tool_models, "save_note", '{"title":42,"debug":true}'),
        "title 类型错误、content 缺失、debug 多余，校验应失败",
    )
    expected_fields = {"title", "content", "debug"}
    assert_equal(
        "说明应点出所有需要修正的字段",
        expected=expected_fields,
        actual={name for name in expected_fields if name in error},
    )
    assert_equal(
        "给模型的错误说明只需要字段和原因，删掉库的链接、类名和内部错误代号",
        expected=[],
        actual=re.findall(
            r"https?://\S+|\b(?:pydantic\w*|ValidationError|SaveNoteArguments|"
            r"input_value|input_type|extra_forbidden|string_type)\b",
            error,
            flags=re.IGNORECASE,
        ),
    )
    # 逐个检查字段和反馈内容。不同字段可以共用同一句修复建议。
    # 最后一列是没有问题、也就不该提到的字段。多余字段的说明可以顺便列出允许的字段，不限制。
    extra = f"extra_{uuid4().hex[:4]}"
    examples: list[tuple[str, str, str, str, set[str]]] = [
        ("save_note", '{"title":42,"content":"正文"}', "title", "须为字符串", {"content", "debug"}),
        ("save_note", '{"title":"标题"}', "content", "须补齐正文", {"debug"}),
        ("save_note", f'{{"title":"a","content":"b","{extra}":1}}', extra, "须删除", {"debug"}),
        ("slow_task", '{"seconds":0}', "seconds", "须为 1～60", {"title", "debug"}),
        ("calculator", '{"expression":"1@2"}', "expression", "有不允许的字符", {"title", "debug"}),
    ]
    for name, raw, field, rule, clean in examples:
        note = f"{name} 收到 {raw}，应提示 {field} 的问题"
        error = error_text(parse(tool_models, name, raw), note)
        reason = marker(field).sub("", error)
        if reason == error or not any(char.isalnum() for char in reason):
            raise AssertionError(
                explain(note, expected=f"{field} 的修复提示，例如「{field}：{rule}」", actual=error)
            )
        if mentioned := sorted(other for other in clean if marker(other).search(error)):
            raise AssertionError(
                explain(
                    f"{note}。{'、'.join(mentioned)} 没有问题，不要提到，否则模型会去改对的字段",
                    expected=f"只说 {field}",
                    actual=error,
                )
            )

    # 同一个字段错法不同，原因也要不同，模型才知道怎么改
    for field, limit in [("title", 100), ("content", 2000)]:
        good = {"title": "标题", "content": "正文"}
        without = {name: value for name, value in good.items() if name != field}
        reasons = {
            case: error_text(
                parse(tool_models, "save_note", json.dumps(arguments, ensure_ascii=False)),
                f"save_note 的 {field} {case}",
            )
            for case, arguments in {
                "没有传": without,
                "是数字": {**good, field: 42},
                f"有 {limit + 1} 个字": {**good, field: "笔" * (limit + 1)},
            }.items()
        }
        if len(set(reasons.values())) < len(reasons):
            raise AssertionError(
                explain(
                    f"save_note 的 {field} 分别是没有传、类型不对、太长，说明要写出各自的原因",
                    expected="三段不同的说明",
                    actual="；".join(f"{case} → {text!r:.80}" for case, text in reasons.items()),
                )
            )


def marker(field: str) -> re.Pattern[str]:
    """整个字段名，不匹配更长的名字里的一段。"""
    return re.compile(rf"(?<![a-zA-Z0-9_]){field}(?![a-zA-Z0-9_])")


class LookupArguments(BaseModel):
    """判题临时登记的工具参数，学习者的代码没见过它。"""

    model_config = ConfigDict(extra="forbid")

    city: str = Field(min_length=2, max_length=17, description="要查询的城市")


def definitions_by_name(tool_models: ModuleType) -> dict[str, dict[str, Any]]:
    definitions = call_within(tool_models.tool_definitions, seconds=2)
    try:
        items = json.loads(json.dumps(definitions, allow_nan=False))
        return {item["function"]["name"]: item["function"] for item in items}
    except (TypeError, ValueError, KeyError) as error:
        raise AssertionError(
            explain(
                "tool_definitions() 的结果要能转成 JSON 发给模型",
                expected='列表，每一项形如 {"type": "function", "function": {"name": …}}',
                actual=f"{definitions!r:.300}（{type(error).__name__}：{error}）",
            )
        ) from None


def check_generated(tool_models: ModuleType) -> None:
    """往登记表里临时加一个工具，说明里要跟着多出它的参数。"""
    name = f"lookup_{uuid4().hex[:6]}"
    note = "判题往 TOOL_MODELS 里临时登记了一个新工具（一段说明加一个参数模型）"
    table = getattr(tool_models, "TOOL_MODELS", None)
    entry = table.get("slow_task") if isinstance(table, dict) else None
    if not isinstance(table, dict) or not isinstance(entry, tuple) or len(entry) != 2:
        raise AssertionError(
            explain(
                "判题要用登记表 TOOL_MODELS 临时加一个工具",
                expected="保留起始代码里的写法：工具名对应（说明，参数模型）",
                actual=f"{table!r:.200}",
            )
        )
    before = dict(table)
    table[name] = ("查询城市的天气", LookupArguments)
    try:
        definition = definitions_by_name(tool_models).get(name)
        accepted = parse(tool_models, name, '{"city":"杭州"}')
        # 已有的工具换一个同名的模型，说明也要跟着换：识破按工具名、按类名手写的 Schema
        for old, (_, model) in before.items():
            same_name = getattr(model, "__name__", "LookupArguments")
            table[old] = ("查询城市的天气", type(same_name, (LookupArguments,), {}))
        replaced = {old: definitions_by_name(tool_models).get(old, {}) for old in before}
    finally:
        table.clear()
        table.update(before)
    if definition is None:
        raise AssertionError(
            explain(
                f"{note}，工具说明要跟着多出一项",
                expected=f"说明里有 {name}",
                actual="说明里没有它。可能是说明单独手写了一份，没有从登记表里的模型生成",
            )
        )
    assert_equal(
        f"{note}，它的说明文字也来自登记表",
        expected="查询城市的天气",
        actual=definition.get("description"),
    )
    parameters = definition.get("parameters", {})
    prop = parameters.get("properties", {}).get("city", {})
    assert_equal(
        f"{note}，参数的约束要来自它的模型",
        expected={"type": "string", "minLength": 2, "maxLength": 17},
        actual={key: prop.get(key) for key in ("type", "minLength", "maxLength")},
    )
    assert_equal(
        f"{note}，按登记表也应能解析它的参数",
        expected="杭州",
        actual=getattr(accepted, "city", accepted),
    )
    for old, item in replaced.items():
        assert_equal(
            f"判题把 TOOL_MODELS 里的 {old} 临时换成另一个参数模型，它的参数说明也要跟着换。"
            "没有换，可能是这个工具的 Schema 单独手写了一份",
            expected=["city"],
            actual=sorted(item.get("parameters", {}).get("properties", {})),
        )


def test_tool_definitions(tool_models: ModuleType) -> None:
    """工具说明由登记表里的参数模型生成，约束和运行时校验一致"""
    definitions = call_within(tool_models.tool_definitions, seconds=2)
    if not isinstance(definitions, list):
        raise AssertionError(
            explain(
                "tool_definitions() 要返回列表" + ("，是不是忘了 return" * (definitions is None)),
                expected="每个工具一项的列表",
                actual=f"{definitions!r:.200}",
            )
        )
    encoded = call_within(lambda: json.dumps(definitions, allow_nan=False), seconds=2)
    names = ("calculator", "save_note", "slow_task")
    items = json.loads(encoded)
    by_name = {item["function"]["name"]: item["function"] for item in items if "function" in item}
    assert_equal("模型需要三个已注册的工具", expected=sorted(names), actual=sorted(by_name))
    assert_equal(
        "每个定义的 type 都应是 function",
        expected=["function"] * 3,
        actual=[item.get("type") for item in items],
    )
    expected = {
        "calculator": {"expression": {"type": "string", "minLength": 1, "maxLength": 200}},
        "save_note": {
            "title": {"type": "string", "minLength": 1, "maxLength": 100},
            "content": {"type": "string", "minLength": 1, "maxLength": 2000},
        },
        "slow_task": {"seconds": {"type": "integer", "minimum": 1, "maximum": 60}},
    }
    for name, fields in expected.items():
        definition = by_name[name]
        assert_equal(
            f"{name} 需要一段工具说明",
            expected=True,
            actual=bool(definition.get("description", "").strip()),
        )
        schema = definition.get("parameters", {})
        assert_equal(f"{name} 参数必须是 JSON 对象", expected="object", actual=schema.get("type"))
        assert_equal(
            f"{name} 校验时拒绝未声明字段，Schema 也应禁止多余字段",
            expected=False,
            actual=schema.get("additionalProperties"),
        )
        assert_equal(
            f"{name} 的必填字段应和模型一致",
            expected=set(fields),
            actual=set(schema.get("required", [])),
        )
        properties = schema.get("properties", {})
        assert_equal(
            f"{name} 的 Schema 只能声明本工具实际接受的字段",
            expected=set(fields),
            actual=set(properties),
        )
        for field_name, constraints in fields.items():
            prop = properties[field_name]
            assert_equal(
                f"{name}.{field_name} 要告诉模型这个参数的含义",
                expected=True,
                actual=bool(prop.get("description", "").strip()),
            )
            assert_equal(
                f"{name}.{field_name} 的类型和范围应和运行时校验一致",
                expected=constraints,
                actual={key: prop.get(key) for key in constraints},
            )
        if name == "calculator":
            pattern = properties["expression"].get("pattern", "")
            # 换行放在中间，避免 Python re 和 ECMA-262 对末尾 $ 的处理差异。
            for sample, accepted in [
                ("(12 - 3.1) + 4 * 5 / 6", True),
                ("1x2", False),
                ("1@2", False),
                ("1\t2", False),
                ("1\n2", False),
                ("１+２", False),
            ]:
                raw = json.dumps({"expression": sample})
                result = parse(tool_models, name, raw)
                assert_equal(
                    f"calculator.expression 为 {sample!r} 时，Schema 的字符限制要与实际校验一致",
                    expected=(accepted, accepted),
                    actual=(re.search(pattern, sample) is not None, not isinstance(result, str)),
                )

    check_generated(tool_models)


def test_error_lists(tool_models: ModuleType) -> None:
    """每条调用日志的默认错误列表独立"""
    a = call_within(lambda: tool_models.ToolCallLog("calculator"), seconds=2)
    b = call_within(lambda: tool_models.ToolCallLog("calculator"), seconds=2)
    assert_equal("刚创建的日志应当还没有错误", expected=([], []), actual=(a.errors, b.errors))
    call_within(lambda: a.errors.append("表达式有误"), seconds=2)
    assert_equal("记录第一条调用的错误不应污染第二条调用", expected=[], actual=b.errors)
    c = call_within(lambda: tool_models.ToolCallLog("calculator"), seconds=2)
    assert_equal("后建的日志也应得到空列表", expected=[], actual=c.errors)

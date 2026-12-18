import json
import re
from functools import partial
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within, explain
from pydantic import ValidationError


def parse(tool_models: ModuleType, name: str, raw: str) -> object:
    return call_within(lambda: tool_models.parse_tool_call(name, raw), seconds=2)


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


def test_unknown_tool(tool_models: ModuleType) -> None:
    """工具名未注册时返回未知工具的说明"""
    result = parse(tool_models, "missing_tool", "{}")
    error = error_text(result, "未注册的工具名不能交给任何一个参数模型")
    assert_equal(
        "错误说明要让模型知道工具名本身无效",
        expected=True,
        actual="工具" in error and "missing_tool" in error,
    )


def test_strict_types(tool_models: ModuleType) -> None:
    """字段类型错误时拒绝输入，数字字符串和布尔值不能代替整数"""
    for name, raw in [
        ("slow_task", '{"seconds":"12"}'),
        ("slow_task", '{"seconds":true}'),
        ("slow_task", '{"seconds":12.5}'),
        ("slow_task", '{"seconds":null}'),
        ("save_note", '{"title":42,"content":"可以"}'),
        ("calculator", '{"expression":["2+3"]}'),
    ]:
        error_text(parse(tool_models, name, raw), f"{name} 收到 {raw}，字段类型不符，应该返回错误")


def test_constraints(tool_models: ModuleType) -> None:
    """拒绝不合规的运算表达式、笔记长度和等待秒数"""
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


def test_json_object(tool_models: ModuleType) -> None:
    """非法 JSON 或顶层不是对象时返回 JSON 对象错误"""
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
    examples = [
        ("save_note", '{"title":42,"content":"正文"}', "title", "标题须为字符串"),
        ("save_note", '{"title":"标题"}', "content", "须补齐正文"),
        ("save_note", '{"title":"标题","content":"正文","debug":true}', "debug", "须删除多余字段"),
        ("slow_task", '{"seconds":0}', "seconds", "等待秒数须为 1～60"),
        ("calculator", '{"expression":"1@2"}', "expression", "须使用允许的表达式字符"),
    ]
    for name, raw, field, rule in examples:
        note = f"{name} 收到 {raw}，应提示 {field} 的问题"
        error = error_text(parse(tool_models, name, raw), note)
        marker = re.compile(rf"(?<![a-zA-Z0-9_]){field}(?![a-zA-Z0-9_])")
        if not marker.search(error) or not any(char.isalnum() for char in marker.sub("", error)):
            raise AssertionError(
                explain(note, expected=f"{field} 的修复提示，例如「{rule}」", actual=error)
            )


def test_tool_definitions(tool_models: ModuleType) -> None:
    """三个工具的 Schema 包含字段说明、实际约束，并禁止多余字段"""
    definitions = call_within(tool_models.tool_definitions, seconds=2)
    assert_equal(
        "模型请求的工具定义应当能序列化成 JSON",
        expected=True,
        actual=isinstance(definitions, list),
    )
    encoded = call_within(lambda: json.dumps(definitions, allow_nan=False), seconds=2)
    names = ("calculator", "save_note", "slow_task")
    items = json.loads(encoded)
    assert_equal(
        "每个定义的 type 都应是 function",
        expected=["function"] * 3,
        actual=[item.get("type") for item in items],
    )
    by_name = {item.get("function", {}).get("name"): item["function"] for item in items}
    assert_equal("模型需要三个已注册的工具", expected=set(names), actual=set(by_name))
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


def test_error_lists(tool_models: ModuleType) -> None:
    """每条调用日志的默认错误列表独立"""
    a = call_within(lambda: tool_models.ToolCallLog("calculator"), seconds=2)
    b = call_within(lambda: tool_models.ToolCallLog("calculator"), seconds=2)
    assert_equal("刚创建的日志应当还没有错误", expected=([], []), actual=(a.errors, b.errors))
    call_within(lambda: a.errors.append("表达式有误"), seconds=2)
    assert_equal("记录第一条调用的错误不应污染第二条调用", expected=[], actual=b.errors)
    c = call_within(lambda: tool_models.ToolCallLog("calculator"), seconds=2)
    assert_equal("后建的日志也应得到空列表", expected=[], actual=c.errors)

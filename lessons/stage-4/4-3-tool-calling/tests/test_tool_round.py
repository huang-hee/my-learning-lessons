import json
import os
import shutil
import subprocess
from copy import deepcopy
from functools import partial
from pathlib import Path
from types import ModuleType
from typing import cast

from lesson_kit import assert_equal, call_within, explain

type JsonObject = dict[str, object]

NODE_PATTERN_CHECK = """
import { readFileSync } from 'node:fs';

const { pattern, samples } = JSON.parse(readFileSync(0, 'utf8'));
let expression;
try {
  expression = new RegExp(pattern, 'u');
} catch (error) {
  if (!(error instanceof SyntaxError)) throw error;
}
const matches = expression ? samples.map((sample) => expression.test(sample)) : null;
process.stdout.write(JSON.stringify(matches));
"""


def object_of(value: object, note: str) -> JsonObject:
    if not isinstance(value, dict):
        raise AssertionError(explain(note, expected="对象", actual=value))
    return cast(JsonObject, value)


def assert_error(value: object, code: str, note: str) -> None:
    error = value.get("error") if isinstance(value, dict) else None
    if not isinstance(error, dict):
        raise AssertionError(
            explain(note, expected=f"含 error.code={code} 的错误结果", actual=value)
        )
    assert_equal(note, expected=code, actual=error.get("code"))
    message = error.get("message")
    assert_equal(
        "失败结果应带有可读的 message",
        expected=True,
        actual=isinstance(message, str) and bool(message.strip()),
    )


def assert_schema_number(note: str, expected: int, actual: object) -> None:
    if not isinstance(actual, (int, float)) or isinstance(actual, bool) or actual != expected:
        raise AssertionError(explain(note, expected=expected, actual=actual))


def match_schema_pattern(pattern: str, samples: list[str]) -> list[bool]:
    node = shutil.which("node")
    if node is None:
        raise AssertionError(
            explain(
                "检查单价 Schema 的 pattern",
                expected="PATH 上有 Node.js，可通过 pnpm lesson doctor 检查",
                actual="找不到 node",
            )
        )
    system_root = os.environ.get("SystemRoot")
    try:
        result = subprocess.run(
            [str(Path(node).resolve()), "--input-type=module", "--eval", NODE_PATTERN_CHECK],
            input=json.dumps({"pattern": pattern, "samples": samples}),
            capture_output=True,
            encoding="utf-8",
            cwd=Path(__file__).resolve().parent,
            env={"SystemRoot": system_root} if system_root else {},
            timeout=3,
            check=True,
        )
    except subprocess.TimeoutExpired:
        raise AssertionError(
            explain("检查单价 Schema 的 pattern", expected="3 秒内完成匹配", actual="匹配超时")
        ) from None
    except subprocess.CalledProcessError as error:
        raise AssertionError(
            explain(
                "检查单价 Schema 的 pattern",
                expected="Node.js 返回匹配结果",
                actual=f"Node.js 退出码 {error.returncode}",
            )
        ) from None
    except OSError as error:
        raise AssertionError(
            explain("启动 Node.js 检查单价 Schema", expected="成功启动", actual=str(error))
        ) from None
    matches = cast(list[bool] | None, json.loads(result.stdout))
    if matches is None:
        raise AssertionError(
            explain("检查单价 Schema 的 pattern", expected="有效的 JavaScript 正则", actual=pattern)
        )
    return matches


def make_call(call_id: str, name: str, arguments: str) -> JsonObject:
    return {
        "id": call_id,
        "type": "function",
        "function": {"name": name, "arguments": arguments},
    }


def by_call_id(messages: list[JsonObject]) -> dict[str, object]:
    results: dict[str, object] = {}
    for message in messages:
        assert_equal("用 role 标明这是工具结果", expected="tool", actual=message.get("role"))
        call_id = message.get("tool_call_id")
        if not isinstance(call_id, str) or call_id in results:
            raise AssertionError(
                explain("工具结果无法对应到调用", expected="唯一的 tool_call_id", actual=call_id)
            )
        content = message.get("content")
        if not isinstance(content, str):
            raise AssertionError(
                explain("工具结果的 content 类型不对", expected="JSON 字符串", actual=content)
            )
        try:
            results[call_id] = json.loads(content)
        except ValueError:
            raise AssertionError(
                explain("工具结果的 content 无法解析", expected="JSON 字符串", actual=content)
            ) from None
    return results


def test_tool_definitions(tools: ModuleType) -> None:
    """声明查天气和算账的参数约束"""
    entries = call_within(tools.tool_definitions, seconds=1)
    if not isinstance(entries, list) or len(entries) != 2:
        raise AssertionError(explain("读取请求中的 tools", expected="两项工具定义", actual=entries))

    declared: dict[str, JsonObject] = {}
    for entry in entries:
        definition = object_of(entry, "读取一项工具定义")
        assert_equal("声明函数类型", expected="function", actual=definition.get("type"))
        function = object_of(definition.get("function"), "读取函数定义")
        name, description = function.get("name"), function.get("description")
        if not isinstance(name, str) or not isinstance(description, str) or not description.strip():
            raise AssertionError(
                explain("描述工具用途", expected="工具名和非空用途说明", actual=function)
            )
        declared[name] = object_of(function.get("parameters"), "读取 parameters Schema")

    assert_equal(
        "模型只应看到这两个工具", expected={"get_weather", "calculate_bill"}, actual=set(declared)
    )
    fields = {"get_weather": {"city"}, "calculate_bill": {"unit_price", "quantity"}}
    for name, required_keys in fields.items():
        params = declared[name]
        props = object_of(params.get("properties"), f"{name} 缺少属性定义")
        assert_equal(f"{name} 接收对象", expected="object", actual=params.get("type"))
        additional = params.get("additionalProperties")
        if additional is not False:
            raise AssertionError(
                explain(f"{name} 禁止额外字段", expected="布尔值 false", actual=additional)
            )
        assert_equal(f"{name} 声明全部字段", expected=required_keys, actual=set(props))
        required = params.get("required")
        if not isinstance(required, list) or not all(isinstance(key, str) for key in required):
            raise AssertionError(
                explain(f"{name} 声明必填字段", expected=required_keys, actual=required)
            )
        assert_equal(f"{name} 声明必填字段", expected=required_keys, actual=set(required))

    weather_props = object_of(declared["get_weather"]["properties"], "天气字段")
    city = object_of(weather_props["city"], "城市字段")
    assert_equal("城市字段类型", expected="string", actual=city.get("type"))
    assert_schema_number("城市长度下限", expected=1, actual=city.get("minLength"))
    assert_schema_number("城市长度上限", expected=20, actual=city.get("maxLength"))

    bill_props = object_of(declared["calculate_bill"]["properties"], "读取算账字段定义")
    price = object_of(bill_props["unit_price"], "读取单价定义")
    quantity = object_of(bill_props["quantity"], "读取数量定义")
    assert_equal("单价用金额字符串", expected="string", actual=price.get("type"))
    pattern = price.get("pattern")
    if not isinstance(pattern, str):
        raise AssertionError(explain("读取单价约束", expected="约束格式的 pattern", actual=pattern))
    samples = [
        ("0", True),
        ("1.7", True),
        ("0.10", True),
        ("9999999.99", True),
        ("", False),
        (".5", False),
        ("1.", False),
        (".", False),
        ("１.７", False),
        (" 0.10", False),
        ("1e2", False),
        ("-0.10", False),
        ("0.101", False),
        ("10000000", False),
        ("0.10元", False),
        ("0.10Z", False),
    ]
    matches = match_schema_pattern(pattern, [value for value, _ in samples])
    for (value, valid), actual in zip(samples, matches, strict=True):
        assert_equal(f"单价定义应能区分 {value!r}", expected=valid, actual=actual)
    assert_equal("数量类型", expected="integer", actual=quantity.get("type"))
    assert_schema_number("数量下限", expected=1, actual=quantity.get("minimum"))
    assert_schema_number("数量上限", expected=9999, actual=quantity.get("maximum"))


def test_weather(tools: ModuleType) -> None:
    """按城市查演示天气，查不到时返回可区分的错误"""
    for city, temperature, condition in [
        ("上海", 22, "多云"),
        ("北京", 15, "晴"),
        ("成都", 18, "小雨"),
    ]:
        actual = call_within(partial(tools.get_weather, {"city": city}), seconds=1)
        assert_equal(
            f"查找{city}的虚构天气",
            expected={"city": city, "temperature_c": temperature, "condition": condition},
            actual=actual,
        )
    missing = call_within(lambda: tools.get_weather({"city": "杭州"}), seconds=1)
    assert_error(missing, "weather_unavailable", "天气表查不到时不能伪造结果")


def test_bill(tools: ModuleType) -> None:
    """精确计算人民币总额并保留两位小数"""
    for unit_price, quantity, total in [
        ("0.10", 3, "0.30"),
        ("1.7", 17, "28.90"),
        ("19.99", 7, "139.93"),
        ("3", 18, "54.00"),
        ("0", 9999, "0.00"),
        ("9999999.99", 9999, "99989999900.01"),
    ]:
        args = {"unit_price": unit_price, "quantity": quantity}
        actual = call_within(partial(tools.calculate_bill, args), seconds=1)
        assert_equal(
            f"结算单价 {unit_price} 元、数量 {quantity}",
            expected={"total": total, "currency": "CNY"},
            actual=actual,
        )


def test_argument_text(tools: ModuleType) -> None:
    """区分损坏的 JSON 和有效 JSON 中的非对象参数"""
    for raw, code in [
        ('{"city":', "invalid_json"),
        ('{"city": NaN}', "invalid_json"),
        ("[]", "invalid_arguments"),
        ("null", "invalid_arguments"),
        ('"上海"', "invalid_arguments"),
    ]:
        actual = call_within(partial(tools.execute_tool, "get_weather", raw), seconds=1)
        assert_error(actual, code, f"从模型收到的参数文本是 {raw!r}")


def test_argument_fields(tools: ModuleType) -> None:
    """拒绝缺失、多余、类型错误和超出范围的参数"""
    invalid_calls: list[tuple[str, JsonObject]] = [
        ("get_weather", {}),
        ("get_weather", {"city": "  "}),
        ("get_weather", {"city": "北" * 21}),
        ("get_weather", {"city": 12}),
        ("get_weather", {"city": "上海", "units": "F"}),
        ("calculate_bill", {"unit_price": "12.30"}),
        ("calculate_bill", {"unit_price": "0.10", "quantity": 1, "discount": 5}),
    ]
    for wrong_unit_price in (
        0.10,
        "",
        "-0.01",
        "+1",
        "1\n",
        "1e2",
        "NaN",
        "0.005",
        "10000000",
        "１.７",
    ):
        invalid_calls.append(("calculate_bill", {"unit_price": wrong_unit_price, "quantity": 1}))
    for wrong_quantity in (True, False, 1.0, "2", None, 0, -2, 10000):
        invalid_calls.append(("calculate_bill", {"unit_price": "0.10", "quantity": wrong_quantity}))

    for name, args in invalid_calls:
        actual = call_within(partial(tools.execute_tool, name, json.dumps(args)), seconds=1)
        assert_error(actual, "invalid_arguments", f"{name} 应拒绝这一组参数 {args!r}")


def test_dispatch(tools: ModuleType) -> None:
    """按登记的工具名分派，未知名称返回错误"""
    cases = [
        (
            "get_weather",
            '{"city":"北京"}',
            {"city": "北京", "temperature_c": 15, "condition": "晴"},
        ),
        (
            "calculate_bill",
            '{"unit_price":"0.25","quantity":3}',
            {"total": "0.75", "currency": "CNY"},
        ),
    ]
    for name, arguments, expected in cases:
        result = call_within(partial(tools.execute_tool, name, arguments), seconds=1)
        assert_equal(f"登记的 {name} 应实际执行", expected=expected, actual=result)
    for name in ("save_note", "eval", "get_weather.upper"):
        result = call_within(partial(tools.execute_tool, name, "{}"), seconds=1)
        assert_error(result, "unknown_tool", f"{name} 不在登记表中")


def test_followup(tools: ModuleType) -> None:
    """保留对话历史和调用消息，按原 ID 回传每笔结果"""
    history = [
        {"role": "system", "content": "用给定工具完成任务"},
        {"role": "user", "content": "比价"},
    ]
    assistant: JsonObject = {
        "role": "assistant",
        "content": "我先算两种单价的总额。",
        "tool_calls": [
            make_call("order:apples", "calculate_bill", '{"unit_price":"2.50","quantity":3}'),
            make_call("order:pears", "calculate_bill", '{"unit_price":"0.10","quantity":3}'),
        ],
    }
    history_before, assistant_before = deepcopy(history), deepcopy(assistant)
    followup = call_within(partial(tools.build_followup, history, assistant), seconds=1)
    assert_equal("原有历史不能被修改", expected=history_before, actual=history)
    assert_equal("原有调用不能被修改", expected=assistant_before, actual=assistant)
    assert_equal(
        "结果之前应保留原记录和发出调用的 assistant 消息",
        expected=[*history_before, assistant_before],
        actual=followup[: len(history) + 1],
    )
    assert_equal(
        "同名调用也要按各自 ID 记录",
        expected={
            "order:apples": {"total": "7.50", "currency": "CNY"},
            "order:pears": {"total": "0.30", "currency": "CNY"},
        },
        actual=by_call_id(followup[len(history) + 1 :]),
    )


def test_failure_does_not_drop_successes(tools: ModuleType) -> None:
    """单个调用失败仍回传该条错误，且继续处理其余调用"""
    history = [{"role": "user", "content": "查天气和算账"}]
    assistant: JsonObject = {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            make_call("weather/bad", "get_weather", '{"city":'),
            make_call("bill/bad", "calculate_bill", '{"unit_price":"1.50","quantity":true}'),
            make_call("bill/good", "calculate_bill", '{"unit_price":"1.50","quantity":3}'),
            make_call("unavailable", "get_weather", '{"city":"深圳"}'),
            make_call("missing", "no_such_tool", "{}"),
        ],
    }
    followup = call_within(partial(tools.build_followup, history, assistant), seconds=1)
    results = by_call_id(followup[2:])
    assert_equal(
        "成功和失败的每一条调用都要有结果",
        expected={"weather/bad", "bill/bad", "bill/good", "unavailable", "missing"},
        actual=set(results),
    )
    assert_equal(
        "解析失败和字段校验失败后仍执行合法的算账",
        expected={"total": "4.50", "currency": "CNY"},
        actual=results["bill/good"],
    )
    assert_error(results["weather/bad"], "invalid_json", "解析失败要写回对应 ID")
    assert_error(results["bill/bad"], "invalid_arguments", "字段校验失败要写回对应 ID")
    assert_error(results["unavailable"], "weather_unavailable", "业务失败要写回对应 ID")
    assert_error(results["missing"], "unknown_tool", "未登记名称也要写回对应 ID")


def test_plain_answer(tools: ModuleType) -> None:
    """助手只返回普通文本时不生成工具消息"""
    history = [{"role": "user", "content": "你好"}]
    for assistant in [
        {"role": "assistant", "content": "你好"},
        {"role": "assistant", "content": "你好", "tool_calls": []},
        {"role": "assistant", "content": "你好", "tool_calls": None},
    ]:
        actual = call_within(partial(tools.build_followup, history, assistant), seconds=1)
        assert_equal("这条回复没有请求调用工具", expected=[*history, assistant], actual=actual)

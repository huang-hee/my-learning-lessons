import json
import os
import shutil
import subprocess
from copy import deepcopy
from functools import partial
from pathlib import Path
from types import ModuleType
from typing import cast

import pytest
from lesson_kit import assert_equal, assert_no_raise, assert_raises, call_within, explain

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


def code_of(value: object) -> object:
    error = value.get("error") if isinstance(value, dict) else None
    return error.get("code") if isinstance(error, dict) else None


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
    """声明查天气和算账的参数约束，写清支持范围和单位"""
    entries = call_within(tools.tool_definitions, seconds=1)
    if not isinstance(entries, list) or len(entries) != 2:
        raise AssertionError(explain("读取请求中的 tools", expected="两项工具定义", actual=entries))

    declared: dict[str, JsonObject] = {}
    explained: dict[str, str] = {}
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
        explained[name] = description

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
        for key in sorted(required_keys):
            text = object_of(props[key], f"{name} 的 {key} 定义").get("description")
            if not isinstance(text, str) or not text.strip():
                raise AssertionError(
                    explain(
                        f"{name} 的参数 {key} 没有说明，模型只能猜它的含义",
                        expected=f"{key} 带一段非空的 description",
                        actual=text,
                    )
                )
            explained[name] += text

    cities = [city for city in ("上海", "北京", "成都") if city not in explained["get_weather"]]
    if cities:
        raise AssertionError(
            explain(
                f"查天气的说明没有写清支持范围，缺少：{'、'.join(cities)}",
                expected="工具或参数的 description 里写出三个支持的城市",
                actual=explained["get_weather"],
            )
        )
    if not any(unit in explained["calculate_bill"] for unit in ("人民币", "元", "CNY")):
        raise AssertionError(
            explain(
                "算账的说明没有写清金额单位",
                expected="工具或参数的 description 里写出人民币或元",
                actual=explained["calculate_bill"],
            )
        )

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
    # 整数的 exclusiveMinimum: 0 和 minimum: 1 是同一个意思
    above, below = quantity.get("exclusiveMinimum"), quantity.get("exclusiveMaximum")
    if above is None:
        assert_schema_number("数量下限（minimum）", expected=1, actual=quantity.get("minimum"))
    else:
        assert_schema_number("数量下限（exclusiveMinimum）", expected=0, actual=above)
    if below is None:
        assert_schema_number("数量上限（maximum）", expected=9999, actual=quantity.get("maximum"))
    else:
        assert_schema_number("数量上限（exclusiveMaximum）", expected=10000, actual=below)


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
        ("[" * 200_000, "invalid_json"),
    ]:
        actual = call_within(partial(tools.execute_tool, "get_weather", raw), seconds=2)
        shown = raw if len(raw) <= 40 else f"{raw[:10]}…（共 {len(raw)} 个字符）"
        assert_error(actual, code, f"从模型收到的参数文本是 {shown!r}")

    # 能通过 JSON 解析，却编码不成 UTF-8 的文字
    raw = r'{"city":"\ud800"}'
    actual = call_within(partial(tools.execute_tool, "get_weather", raw), seconds=1)
    if not isinstance(actual, dict) or not isinstance(actual.get("error"), dict):
        raise AssertionError(
            explain(f"参数文本 {raw} 不是有效的文字", expected="一条错误结果", actual=actual)
        )
    calls: JsonObject = {"role": "assistant", "tool_calls": [make_call("c1", "get_weather", raw)]}
    followup = call_within(partial(tools.build_followup, [], calls, "tool_calls"), seconds=1)
    contents = [message.get("content") for message in followup if message.get("role") == "tool"]
    try:
        "".join(map(str, contents)).encode("utf-8")
    except UnicodeEncodeError:
        raise AssertionError(
            explain(
                f"参数文本是 {raw} 时，结果消息发不出去",
                expected="content 可以编码成 UTF-8",
                actual=repr(contents),
            )
        ) from None


def test_argument_fields(tools: ModuleType) -> None:
    """拒绝缺失、多余、类型错误和超出范围的参数，说明里写出字段名"""
    invalid_calls: list[tuple[str, JsonObject, str]] = [
        ("get_weather", {}, "city"),
        ("get_weather", {"city": "  "}, "city"),
        ("get_weather", {"city": "北" * 21}, "city"),
        ("get_weather", {"city": 12}, "city"),
        ("get_weather", {"city": "上海", "units": "F"}, ""),
        ("calculate_bill", {"unit_price": "12.30"}, "quantity"),
        ("calculate_bill", {"unit_price": "0.10", "quantity": 1, "discount": 5}, ""),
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
        args: JsonObject = {"unit_price": wrong_unit_price, "quantity": 1}
        invalid_calls.append(("calculate_bill", args, "unit_price"))
    for wrong_quantity in (True, False, 1.5, "2", None, 0, -2, 10000):
        args = {"unit_price": "0.10", "quantity": wrong_quantity}
        invalid_calls.append(("calculate_bill", args, "quantity"))

    for name, args, field in invalid_calls:
        actual = call_within(partial(tools.execute_tool, name, json.dumps(args)), seconds=1)
        assert_error(actual, "invalid_arguments", f"{name} 应拒绝这一组参数 {args!r}")
        message = str(object_of(actual["error"], "读取 error").get("message"))
        if field not in message:
            raise AssertionError(
                explain(
                    f"{name} 收到 {args!r}，错误说明没有指出哪个字段不对，模型不知道该改哪里",
                    expected=f"error.message 里出现 {field}",
                    actual=message,
                )
            )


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
    # 后两个是模块里真有、但没有登记成工具的函数
    for name in ("save_note", "eval", "get_weather.upper", "tool_error", "look_up_weather"):
        result = call_within(partial(tools.execute_tool, name, "{}"), seconds=1)
        assert_error(result, "unknown_tool", f"{name} 没有登记成工具，不能执行")


def test_tool_failure(tools: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    """工具内部抛出异常时返回稳定的错误，不外露细节"""
    used = 0

    def broken(_city: str) -> tuple[int, str] | None:
        nonlocal used
        used += 1
        raise ConnectionError("连接 10.0.0.8:5432 失败，用户 weather_admin")

    monkeypatch.setattr(tools, "look_up_weather", broken)
    result = assert_no_raise(
        partial(tools.execute_tool, "get_weather", '{"city":"上海"}'),
        note="天气服务断线时，execute_tool 要返回错误结果",
        seconds=1,
    )
    if code_of(result) == "not_implemented":
        raise AssertionError(
            explain(
                "execute_tool 还没有实现，工具没有执行",
                expected="解析参数后调用 get_weather",
                actual=result,
            )
        )
    assert_equal("查天气要通过 look_up_weather 读数据，读取的次数", expected=1, actual=used)
    assert_error(result, "tool_failed", "天气服务断线")
    text = json.dumps(result, ensure_ascii=False)
    leaked = [
        word
        for word in ("10.0.0.8", "weather_admin", "ConnectionError", "Traceback")
        if word in text
    ]
    if leaked:
        raise AssertionError(
            explain(
                "异常里的内部细节进了工具结果，会发给模型，也可能被转述给用户",
                expected="固定的说明，细节写日志",
                actual=text,
            )
        )


def require_results(messages: list[JsonObject]) -> dict[str, object]:
    if not messages:
        raise AssertionError(
            explain(
                "回传的消息里没有任何工具结果，build_followup 还没有执行调用",
                expected="每个调用一条 role 为 tool 的消息",
                actual=messages,
            )
        )
    return by_call_id(messages)


def check_two_bills(
    history: list[dict[str, str]],
    assistant: JsonObject,
    followup: list[JsonObject],
    *,
    before: tuple[list[dict[str, str]], JsonObject],
) -> None:
    history_before, assistant_before = before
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
        actual=require_results(followup[len(history) + 1 :]),
    )


def check_failures_are_returned(tools: ModuleType) -> None:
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
    followup = call_within(
        partial(tools.build_followup, history, assistant, "tool_calls"), seconds=1
    )
    results = require_results(followup[2:])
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


def test_followup(tools: ModuleType) -> None:
    """保留历史，每个调用按原 ID 回传一条结果，失败的也不例外"""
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
    # 强制指定函数时，有的服务带着调用却报 stop，这也是正常结束
    for finish_reason in ("stop", "tool_calls"):
        followup = call_within(
            partial(tools.build_followup, history, assistant, finish_reason), seconds=1
        )
        check_two_bills(history, assistant, followup, before=(history_before, assistant_before))

    plain_history = [{"role": "user", "content": "你好"}]
    for reply in [
        {"role": "assistant", "content": "你好"},
        {"role": "assistant", "content": "你好", "tool_calls": []},
        {"role": "assistant", "content": "你好", "tool_calls": None},
    ]:
        unchanged = call_within(
            partial(tools.build_followup, plain_history, reply, "stop"), seconds=1
        )
        assert_equal("这条回复没有请求调用工具", expected=[*plain_history, reply], actual=unchanged)

    check_failures_are_returned(tools)


def test_incomplete_reply(tools: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    """回复没有正常结束时抛出 IncompleteReply，一个工具都不执行"""
    executed: list[str] = []

    def recorded(city: str) -> tuple[int, str] | None:
        executed.append(city)
        return 22, "多云"

    monkeypatch.setattr(tools, "look_up_weather", recorded)
    whole = make_call("c1", "get_weather", '{"city":"上海"}')
    half = make_call("c2", "calculate_bill", '{"unit_price":"2')
    samples: list[tuple[str, list[JsonObject], str]] = [
        ("第二个调用的参数只有半截", [whole, half], "length"),
        ("参数碰巧完整，后面可能还有没写出来的调用", [whole], "length"),
        ("内容被服务端过滤", [whole], "content_filter"),
        ("不认识的结束原因", [whole], "model_context_window_exceeded"),
    ]
    for note, calls, finish_reason in samples:
        assistant: JsonObject = {"role": "assistant", "content": None, "tool_calls": calls}
        assert_raises(
            tools.IncompleteReply,
            partial(tools.build_followup, [], assistant, finish_reason),
            note=f"finish_reason 是 {finish_reason}（{note}），要抛出 IncompleteReply",
            seconds=1,
        )
        assert_equal(
            f"finish_reason 是 {finish_reason}（{note}），工具执行的次数",
            expected=0,
            actual=len(executed),
        )

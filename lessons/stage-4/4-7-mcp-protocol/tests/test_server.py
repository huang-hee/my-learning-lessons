import asyncio
import json
import re
import subprocess
from collections.abc import Callable, Sequence
from decimal import Decimal
from pathlib import Path

from lesson_kit import assert_equal, explain, target_dir
from logic import (
    VERSION,
    JsonObject,
    ask,
    entries,
    error_code,
    initialize,
    mapping,
    ping_before_eof,
    ready,
    result,
)

type Transact = Callable[[Sequence[object]], list[JsonObject]]


def test_stdio(transact: Transact) -> None:
    """标准输出逐行返回协议消息，输入关闭后退出"""
    asyncio.run(ping_before_eof(target_dir()))
    first, second = transact([ask("ping-1", "ping"), "坏的 JSON 行", ask(0, "ping")])
    assert_equal(
        "坏行两侧的 ping 仍能收到响应", expected=[{}, {}], actual=[result(first), result(second)]
    )


def test_version(transact: Transact) -> None:
    """初始化返回服务端支持的版本、能力和身份"""
    for proposed in (VERSION, "2099-12-31"):
        (reply,) = transact([initialize(proposed)])
        info = result(reply)
        assert_equal("选定服务端支持的版本", expected=VERSION, actual=info.get("protocolVersion"))
        mapping(info.get("capabilities"), "初始化返回能力对象")
        server = mapping(info.get("serverInfo"), "初始化返回服务端身份")
        assert_equal(
            "身份含非空名称和实现版本",
            expected=True,
            actual=all(
                isinstance(server.get(key), str) and bool(server.get(key))
                for key in ("name", "version")
            ),
        )


def test_lifecycle(transact: Transact) -> None:
    """握手完成前拒绝普通请求，initialized 通知没有响应"""
    before, _init, waiting, duplicate_waiting, after, duplicate_ready = transact(
        [
            ready(),
            ask(0, "no_such_method"),
            initialize(),
            ask(2, "no_such_method"),
            {**initialize(), "id": 5},
            ready(),
            ask(3, "no_such_method"),
            {**initialize(), "id": 4},
        ]
    )
    for note, reply, expected in (
        ("提前到达的 initialized 通知不能跳过初始化", before, -32600),
        ("已初始化但仍在等 initialized 通知时拒绝普通请求", waiting, -32600),
        ("等待 initialized 通知时拒绝重复 initialize", duplicate_waiting, -32600),
        ("收到 initialized 后才分发普通请求，未知方法应报错", after, -32601),
        ("会话就绪后拒绝重复 initialize", duplicate_ready, -32600),
    ):
        assert_equal(note, expected=expected, actual=error_code(reply, note))


def test_tools_list(transact: Transact) -> None:
    """声明工具能力并列出补贴工具及 city 输入结构"""
    info, reply = transact([initialize(), ready(), ask(2, "tools/list")])
    mapping(mapping(result(info)["capabilities"], "读取能力").get("tools"), "读取工具能力")
    tools = entries(result(reply), "tools")
    assert_equal(
        "列出的工具名称", expected=["daily_allowance"], actual=[item.get("name") for item in tools]
    )
    schema = mapping(tools[0].get("inputSchema"), "读取补贴工具的输入结构")
    samples: tuple[tuple[object, bool], ...] = (
        ({"city": "杭州"}, True),
        ({"city": "苏州"}, True),
        ({"city": "晋"}, True),
        ({"city": ""}, False),
        ({"city": 9}, False),
        ({"city": None}, False),
        ({}, False),
        ({"city": "杭州", "debug": True}, False),
        ({"city": "杭州", "region": "浙江"}, False),
        ([{"city": "杭州"}], False),
    )
    try:
        checked = subprocess.run(
            ["node", str(Path(__file__).with_name("check-schema.mjs"))],
            input=json.dumps({"schema": schema, "inputs": [sample for sample, _ in samples]}),
            encoding="utf-8",
            capture_output=True,
            timeout=4,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise AssertionError(
            explain(
                "用公开的 inputSchema 验证 city 样本",
                expected="4 秒内完成验证",
                actual="Schema 校验超时",
            )
        ) from None
    except OSError as error:
        raise AssertionError(
            explain("启动 Schema 校验", expected="可以运行仓库所需的 Node.js", actual=str(error))
        ) from error
    assert checked.returncode == 0, explain(
        "解析工具列表中的 inputSchema",
        expected="能用于验证工具输入的 JSON Schema",
        actual=checked.stderr.strip(),
    )
    for (sample, expected), accepted in zip(samples, json.loads(checked.stdout), strict=True):
        assert_equal(
            f"检查公开的 inputSchema 对样本 {sample!r} 的约束",
            expected="接受" if expected else "拒绝",
            actual="接受" if accepted else "拒绝",
        )


def test_tools_call(transact: Transact) -> None:
    """工具按城市计算补贴，区分协议错误和工具执行失败"""

    def allowance(request_id: int, **arguments: object) -> JsonObject:
        return ask(request_id, "tools/call", name="daily_allowance", arguments=arguments)

    (
        _init,
        hangzhou,
        shanghai,
        chengdu,
        unlisted,
        bad_type,
        empty,
        extra,
        missing,
        unknown,
        malformed,
    ) = transact(
        [
            initialize(),
            ready(),
            allowance(2, city="杭州"),
            allowance(3, city="上海"),
            allowance(4, city="成都"),
            allowance(5, city="苏州"),
            allowance(6, city=9),
            allowance(7, city=""),
            allowance(8, city="杭州", debug=True),
            allowance(9),
            ask(10, "tools/call", name="unknown", arguments={"city": "杭州"}),
            ask(11, "tools/call", name="daily_allowance", arguments="杭州"),
        ]
    )
    for reply, city, amount in (
        (hangzhou, "杭州", 150),
        (shanghai, "上海", 200),
        (chengdu, "成都", 130),
    ):
        tool_result = result(reply)
        (text,) = entries(tool_result, "content")
        body = str(text.get("text", ""))
        assert_equal(
            f"查询 {city} 应成功并返回文本块",
            expected=(False, "text"),
            actual=(tool_result.get("isError", False), text.get("type")),
        )
        amounts = {
            Decimal(number)
            for number in re.findall(r"(?<![0-9.,])([+-]?[0-9]+(?:\.[0-9]+)?)\s*元", body)
        }
        assert city in body and amounts == {amount}, explain(
            f"返回 {city} 的实际补贴金额",
            expected=f"文本包含 {city} 和 {amount} 元的金额",
            actual=body,
        )
    tool_failure = result(unlisted)
    (content,) = entries(tool_failure, "content")
    assert_equal(
        "未收录的城市在工具结果中报告失败",
        expected=(True, "text", True),
        actual=(
            tool_failure.get("isError"),
            content.get("type"),
            "苏州" in str(content.get("text", "")),
        ),
    )
    for case, reply in (
        ("city 是数字", bad_type),
        ("city 是空字符串", empty),
        ("带了额外参数 debug", extra),
        ("缺少 city", missing),
    ):
        failure = result(reply)
        assert_equal(f"{case}时用工具结果标记失败", expected=True, actual=failure.get("isError"))
        content_blocks = entries(failure, "content")
        assert any(
            block.get("type") == "text"
            and isinstance(text_body := block.get("text"), str)
            and text_body.strip()
            for block in content_blocks
        ), explain(
            f"{case}时需要给调用方参数错误说明",
            expected="工具结果里至少有一段非空的错误文本",
            actual=content_blocks,
        )
    assert_equal(
        "请求结构不合法或工具名未知时返回顶层错误",
        expected=[-32602, -32602],
        actual=[error_code(reply) for reply in (unknown, malformed)],
    )


def test_resources(transact: Transact) -> None:
    """声明资源能力，通过 URI 读取差旅规则原文"""
    uri = "policy://travel/domestic"
    info, listed, read, absent = transact(
        [
            initialize(),
            ready(),
            ask(2, "resources/list"),
            ask(3, "resources/read", uri=uri),
            ask(4, "resources/read", uri="policy://travel/unknown"),
        ]
    )
    mapping(mapping(result(info)["capabilities"], "读取能力").get("resources"), "读取资源能力")
    (resource,) = entries(result(listed), "resources")
    (content,) = entries(result(read), "contents")
    assert_equal(
        "读取结果保留 URI、类型和原文中的换行",
        expected=(
            uri,
            uri,
            "text/plain",
            "员工应在行程结束后 15 个自然日内提交报销。\n餐费按出差地日补贴标准计算。",
        ),
        actual=(
            resource.get("uri"),
            content.get("uri"),
            content.get("mimeType"),
            content.get("text"),
        ),
    )
    assert_equal("读取不存在的资源时返回错误", expected=-32002, actual=error_code(absent))


def test_prompts(transact: Transact) -> None:
    """声明提示词能力，用传入的城市生成用户消息"""
    info, listed, first, second, missing, unknown, bad_type, empty = transact(
        [
            initialize(),
            ready(),
            ask(2, "prompts/list"),
            ask(3, "prompts/get", name="check_claim", arguments={"city": "杭州"}),
            ask(4, "prompts/get", name="check_claim", arguments={"city": "苏州"}),
            ask(5, "prompts/get", name="check_claim"),
            ask(6, "prompts/get", name="bad"),
            ask(7, "prompts/get", name="check_claim", arguments={"city": 123}),
            ask(8, "prompts/get", name="check_claim", arguments={"city": ""}),
        ]
    )
    mapping(mapping(result(info)["capabilities"], "读取能力").get("prompts"), "读取提示词能力")
    (prompt,) = entries(result(listed), "prompts")
    (argument,) = entries(prompt, "arguments")
    assert_equal(
        "模板声明 city 为必需参数",
        expected=("check_claim", "city", True),
        actual=(prompt.get("name"), argument.get("name"), argument.get("required")),
    )
    for reply, city in ((first, "杭州"), (second, "苏州")):
        (message,) = entries(result(reply), "messages")
        content = mapping(message.get("content"), "读取生成的提示词消息内容")
        assert_equal(
            "返回代入实际城市的用户消息",
            expected=("user", "text", True),
            actual=(
                message.get("role"),
                content.get("type"),
                city in str(content.get("text", "")),
            ),
        )
    for case, reply in (
        ("缺少 city", missing),
        ("模板未知", unknown),
        ("city 是数字", bad_type),
        ("city 是空字符串", empty),
    ):
        note = f"获取提示词时，{case}应返回顶层参数错误"
        assert_equal(note, expected=-32602, actual=error_code(reply, note))

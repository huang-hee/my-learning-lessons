import asyncio
import json
import re
import subprocess
from collections.abc import Callable, Sequence
from decimal import Decimal
from pathlib import Path

from lesson_kit import assert_equal, explain, target_dir
from logic import (
    META,
    META_CAPABILITIES,
    META_VERSION,
    VERSION,
    JsonObject,
    answer_before_eof,
    ask,
    error_code,
    error_of,
    mapping,
    only,
    result,
)

type Transact = Callable[[Sequence[object]], list[JsonObject]]
RESOURCE_URI = "policy://travel/domestic"


def allowance(request_id: int, **arguments: object) -> JsonObject:
    return ask(request_id, "tools/call", name="daily_allowance", arguments=arguments)


def capability(info: JsonObject, name: str) -> None:
    capabilities = mapping(result(info).get("capabilities"), "读取 server/discover 的 capabilities")
    mapping(capabilities.get(name), f"server/discover 要声明 {name} 能力")


def test_stdio(transact: Transact) -> None:
    """标准输出只有协议消息，坏消息不影响后面的请求，输入关闭后退出"""
    asyncio.run(answer_before_eof(target_dir()))
    replies = transact(
        [
            ask("a", "no/such/method"),
            "这一行不是 JSON",
            "[" * 200_000,
            {"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {}},
            ask(2, "tools/call", name="\ud800", arguments={"city": "\ud800"}),
            ask(0, "no/such/method"),
        ]
    )
    for reply in (replies[0], replies[2]):
        note = "坏消息前后的请求都要有应答，不认识的方法回 -32601"
        assert_equal(note, expected=-32601, actual=error_code(reply, note))


def test_discover(transact: Transact) -> None:
    """server/discover 返回支持的版本、能力和服务身份"""
    (reply,) = transact([ask(1, "server/discover")])
    info = result(reply, "读取 server/discover 的结果")
    assert_equal(
        "supportedVersions 列出服务真正支持的版本",
        expected=[VERSION],
        actual=info.get("supportedVersions"),
    )
    mapping(info.get("capabilities"), "capabilities 是一个对象，没有能力时也要给空对象")
    meta = mapping(info.get("_meta"), "结果的 _meta 里带服务身份")
    server = mapping(meta.get("io.modelcontextprotocol/serverInfo"), "读取 _meta 里的 serverInfo")
    for key in ("name", "version"):
        value = server.get(key)
        assert isinstance(value, str) and value, explain(
            f"serverInfo 的 {key} 是非空字符串", expected="非空字符串", actual=value
        )


def test_meta(transact: Transact) -> None:
    """每条请求都要带版本和客户端能力，缺了返回 -32602"""
    without_version = {key: value for key, value in META.items() if key != META_VERSION}
    without_capabilities = {key: value for key, value in META.items() if key != META_CAPABILITIES}
    minimal = {META_VERSION: VERSION, META_CAPABILITIES: {}}
    good, *bad, last = transact(
        [
            ask(1, "server/discover", minimal),
            {"jsonrpc": "2.0", "id": 2, "method": "server/discover"},
            ask(3, "server/discover", "2026-07-28"),
            ask(4, "server/discover", without_version),
            ask(5, "server/discover", without_capabilities),
            ask(6, "server/discover", {**META, META_VERSION: 20260728}),
            ask(7, "server/discover"),
        ]
    )
    result(good, "clientInfo 是选填的，没带也要正常回答")
    cases = (
        "整个 _meta 都没带（前一条带了也不算）",
        "_meta 不是对象",
        "_meta 里没有 protocolVersion",
        "_meta 里没有 clientCapabilities",
        "protocolVersion 不是字符串",
    )
    for case, reply in zip(cases, bad, strict=True):
        assert_equal(case, expected=-32602, actual=error_code(reply, f"{case}，应当报错"))
    result(last, "坏请求之后，合格的请求照常回答")


def test_version(transact: Transact) -> None:
    """版本不支持时返回 -32022，并给出支持的版本让客户端重试"""
    for requested in ("2025-11-25", "2099-01-01"):
        refused, retried = transact(
            [
                ask(1, "server/discover", {**META, META_VERSION: requested}),
                ask(2, "server/discover"),
            ]
        )
        note = f"请求写着 {requested}，这个服务不支持"
        error = error_of(refused, note)
        assert_equal(note, expected=-32022, actual=error.get("code"))
        data = mapping(error.get("data"), "error.data 里给出支持的版本，客户端才知道换成哪个")
        assert_equal(
            "error.data 的 supported 和 requested",
            expected=([VERSION], requested),
            actual=(data.get("supported"), data.get("requested")),
        )
        result(retried, f"同一个进程里换成 {VERSION} 再发，应当成功")


def test_tools_list(transact: Transact) -> None:
    """声明工具能力，列出补贴工具和 city 的输入结构"""
    info, reply = transact([ask(1, "server/discover"), ask(2, "tools/list")])
    capability(info, "tools")
    tool = only(result(reply), "tools")
    assert_equal("工具名", expected="daily_allowance", actual=tool.get("name"))
    schema = mapping(tool.get("inputSchema"), "读取补贴工具的 inputSchema")
    samples: tuple[tuple[object, bool], ...] = (
        ({"city": "杭州"}, True),
        ({"city": "苏州"}, True),
        ({"city": ""}, False),
        ({"city": 9}, False),
        ({}, False),
        ({"city": "杭州", "debug": True}, False),
        ([{"city": "杭州"}], False),
    )
    try:
        checked = subprocess.run(
            ["node", str(Path(__file__).with_name("check-schema.mjs"))],
            input=json.dumps({"schema": schema, "inputs": [sample for sample, _ in samples]}),
            encoding="utf-8",
            capture_output=True,
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise AssertionError(
            explain("用 Node.js 校验 inputSchema", expected="8 秒内完成", actual=str(error))
        ) from error
    assert checked.returncode == 0, explain(
        "解析工具清单里的 inputSchema",
        expected="能用来校验参数的 JSON Schema",
        actual=checked.stderr.strip(),
    )
    for (sample, expected), accepted in zip(samples, json.loads(checked.stdout), strict=True):
        assert_equal(
            f"按清单里的 inputSchema 校验 {sample!r}",
            expected="接受" if expected else "拒绝",
            actual="接受" if accepted else "拒绝",
        )


def test_tools_call(transact: Transact) -> None:
    """工具按城市返回补贴；查不到用 isError 说明，找不到工具用顶层 error"""
    amounts = {"杭州": 150, "上海": 200, "成都": 130}
    calls = [allowance(index, city=city) for index, city in enumerate(amounts, start=1)]
    failures: dict[str, JsonObject] = {
        "城市没有收录": {"city": "苏州"},
        "city 是数字": {"city": 9},
        "city 是空字符串": {"city": ""},
        "多了一个参数 debug": {"city": "杭州", "debug": True},
        "缺少 city": {},
    }
    calls += [allowance(index, **args) for index, args in enumerate(failures.values(), start=11)]
    calls.append(ask(21, "tools/call", name="unknown", arguments={"city": "杭州"}))
    calls.append(ask(22, "tools/call", name="daily_allowance", arguments="杭州"))
    replies = transact(calls)

    for (city, amount), reply in zip(amounts.items(), replies, strict=False):
        called = result(reply, f"查询 {city}")
        block = only(called, "content")
        assert_equal(
            f"查询 {city} 应当成功，返回一段文本",
            expected=(False, "text"),
            actual=(called.get("isError", False), block.get("type")),
        )
        text = str(block.get("text", ""))
        numbers = re.findall(r"(?<![0-9.,])([+-]?[0-9]+(?:\.[0-9]+)?)\s*元", text)
        assert city in text and {Decimal(number) for number in numbers} == {amount}, explain(
            f"返回 {city} 的补贴", expected=f"文本里有 {city} 和 {amount} 元", actual=text
        )
    for case, reply in zip(failures, replies[3:], strict=False):
        failed = result(reply, f"{case}：工具找到了，失败写在 result 里")
        assert_equal(f"{case}：结果里标明失败", expected=True, actual=failed.get("isError"))
        text = str(only(failed, "content").get("text", ""))
        assert text.strip(), explain(
            f"{case}：告诉模型为什么失败", expected="一段说明文字", actual=text
        )
    for case, reply in (("没有这个工具", replies[-2]), ("arguments 不是对象", replies[-1])):
        note = f"{case}：请求本身有问题，用顶层 error 回答"
        assert_equal(note, expected=-32602, actual=error_code(reply, note))


def test_stateless(transact: Transact) -> None:
    """第一条消息就能调用工具，换一个进程接着调用也一样"""
    (first,) = transact([allowance(1, city="杭州")])
    result(first, "新进程的第一条消息就是 tools/call，没有先问 server/discover")
    transact([ask(1, "server/discover"), ask(2, "tools/list")])
    (again,) = transact([allowance(3, city="杭州")])
    result(again, "清单是上一个进程给的，调用发给了重启后的进程")
    replies = transact(
        [
            ask(1, "server/discover", {**META, META_VERSION: "2025-11-25"}),
            allowance(2, city="杭州"),
            allowance(3, city="上海"),
            allowance(4, city="杭州"),
        ]
    )
    for reply in replies[1:]:
        result(reply, "上一条请求失败或者查了别的城市，都不影响这一条")
    assert_equal(
        "同样的请求得到同样的结果",
        expected=result(replies[1]).get("content"),
        actual=result(replies[3]).get("content"),
    )


def test_resources(transact: Transact) -> None:
    """声明资源能力，按 URI 读出差旅规则原文，没有的 URI 返回 -32602"""
    info, listed, read, absent = transact(
        [
            ask(1, "server/discover"),
            ask(2, "resources/list"),
            ask(3, "resources/read", uri=RESOURCE_URI),
            ask(4, "resources/read", uri="policy://travel/unknown"),
        ]
    )
    capability(info, "resources")
    assert_equal(
        "清单里资源的 URI",
        expected=RESOURCE_URI,
        actual=only(result(listed), "resources").get("uri"),
    )
    content = only(result(read), "contents")
    assert_equal(
        "读出的 URI、类型和原文，换行也要保留",
        expected=(
            RESOURCE_URI,
            "text/plain",
            "员工应在行程结束后 15 个自然日内提交报销。\n餐费按出差地日补贴标准计算。",
        ),
        actual=(content.get("uri"), content.get("mimeType"), content.get("text")),
    )
    note = "读一个不存在的 URI 应当报错"
    assert_equal(note, expected=-32602, actual=error_code(absent, note))


def test_prompts(transact: Transact) -> None:
    """声明提示词能力，用传入的城市生成一条用户消息"""
    info, listed, first, second, *bad = transact(
        [
            ask(1, "server/discover"),
            ask(2, "prompts/list"),
            ask(3, "prompts/get", name="check_claim", arguments={"city": "杭州"}),
            ask(4, "prompts/get", name="check_claim", arguments={"city": "苏州"}),
            ask(5, "prompts/get", name="check_claim"),
            ask(6, "prompts/get", name="check_claim", arguments={"city": ""}),
            ask(7, "prompts/get", name="unknown", arguments={"city": "杭州"}),
        ]
    )
    capability(info, "prompts")
    prompt = only(result(listed), "prompts")
    argument = only(prompt, "arguments")
    assert_equal(
        "模板声明 city 是必填参数",
        expected=("check_claim", "city", True),
        actual=(prompt.get("name"), argument.get("name"), argument.get("required")),
    )
    for reply, city in ((first, "杭州"), (second, "苏州")):
        message = only(result(reply), "messages")
        content = mapping(message.get("content"), "读取提示词消息的 content")
        text = str(content.get("text", ""))
        assert_equal(
            f"返回一条写着{city}的用户消息",
            expected=("user", "text", True),
            actual=(message.get("role"), content.get("type"), city in text),
        )
    for case, reply in zip(("缺少 city", "city 是空字符串", "没有这个模板"), bad, strict=True):
        note = f"{case}：应当报错"
        assert_equal(note, expected=-32602, actual=error_code(reply, note))


def test_result_fields(transact: Transact) -> None:
    """每个结果都带 resultType，清单和资源正文另带缓存提示"""
    cacheable = {
        "server/discover": ask(1, "server/discover"),
        "tools/list": ask(2, "tools/list"),
        "resources/list": ask(3, "resources/list"),
        "resources/read": ask(4, "resources/read", uri=RESOURCE_URI),
        "prompts/list": ask(5, "prompts/list"),
    }
    others = {
        "tools/call": allowance(6, city="杭州"),
        "tools/call（查不到）": allowance(7, city="苏州"),
        "prompts/get": ask(8, "prompts/get", name="check_claim", arguments={"city": "杭州"}),
    }
    replies = transact([*cacheable.values(), *others.values()])
    for method, reply in zip([*cacheable, *others], replies, strict=True):
        body = result(reply, f"读取 {method} 的结果")
        assert_equal(
            f"{method} 的结果写明 resultType，客户端才知道已经完成",
            expected="complete",
            actual=body.get("resultType"),
        )
        if method not in cacheable:
            continue
        ttl = body.get("ttlMs")
        assert type(ttl) is int and ttl >= 0, explain(
            f"{method} 的结果带 ttlMs，告诉客户端能缓存多少毫秒",
            expected="大于等于 0 的整数",
            actual=ttl,
        )
        scope = body.get("cacheScope")
        assert scope in ("public", "private"), explain(
            f"{method} 的结果带 cacheScope", expected="public 或 private", actual=scope
        )

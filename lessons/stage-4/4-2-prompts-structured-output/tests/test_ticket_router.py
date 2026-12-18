import json
import re
from collections.abc import Callable
from copy import deepcopy
from functools import partial
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_no_raise, assert_raises, call_within, explain

TICKET = "我更新邮箱之后，仍然无法登录。"
VALID = '{"category":"access","evidence":"无法登录"}'
EXAMPLE_CATEGORIES = {
    "账单上出现了两笔扣款。": "billing",
    "重置密码后仍然无法登录。": "access",
}


def expect(condition: bool, note: str, *, expected: str, actual: object) -> None:
    if not condition:
        raise AssertionError(explain(note, expected=expected, actual=repr(actual)))


def test_prompt(ticket_router: ModuleType) -> None:
    """提示词区分分类指令、带答案的示例与当前工单"""
    for ticket in (TICKET, "网页字太小，能放大吗？\n这是一条新工单。"):
        messages = assert_no_raise(
            partial(ticket_router.build_messages, ticket), note="构造工单消息", seconds=2
        )
        roles = [message.get("role") for message in messages]
        assert_equal(
            "工单示例要以问答配对的形式放在系统指令和当前工单之间",
            expected=["system", "user", "assistant", "user", "assistant", "user"],
            actual=roles,
        )
        assert_equal("当前工单要原样发出", expected=ticket, actual=messages[-1].get("content"))
        instruction = messages[0].get("content", "")
        expected_terms = ("billing", "access", "other", "evidence")
        missing_terms = [term for term in expected_terms if term not in instruction]
        expect(
            not missing_terms,
            f"系统说明缺少这些名称：{'、'.join(missing_terms)}",
            expected="说明包含 billing、access、other 和 evidence",
            actual=instruction,
        )
        assert_equal(
            "示例应使用练习给定的两条工单，顺序不限",
            expected=set(EXAMPLE_CATEGORIES),
            actual={message["content"] for message in messages[1:5:2]},
        )
        for example_ticket, example_answer in zip(messages[1:5:2], messages[2:5:2], strict=True):
            sample = assert_no_raise(
                partial(json.loads, example_answer["content"]),
                note="示例答案要展示完整的 JSON 对象",
            )
            expect(
                isinstance(sample, dict) and set(sample) == {"category", "evidence"},
                "示例答案字段不对",
                expected="只包含 category 和 evidence",
                actual=sample,
            )
            evidence = sample.get("evidence")
            expect(
                isinstance(evidence, str)
                and bool(evidence.strip())
                and evidence in example_ticket["content"],
                "示例没有展示怎样引用工单原文",
                expected="示例证据是这条示例工单中的非空白片段",
                actual=sample,
            )
            example_text = example_ticket["content"]
            assert_equal(
                f"示例「{example_text}」应给出对应的分类",
                expected=EXAMPLE_CATEGORIES[example_text],
                actual=sample["category"],
            )


def test_schema(ticket_router: ModuleType) -> None:
    """Schema 限定两个必填字段并拒绝多余字段"""
    response_format = assert_no_raise(
        ticket_router.build_response_format, note="构造 Schema 请求选项", seconds=2
    )
    fmt = assert_no_raise(
        lambda: json.loads(json.dumps(response_format, allow_nan=False)),
        note="将 Schema 请求选项编码成 JSON",
        seconds=2,
    )
    assert_equal("请求应开启 JSON Schema 模式", expected="json_schema", actual=fmt.get("type"))
    config = fmt.get("json_schema", {})
    name = config.get("name")
    expect(
        isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name) is not None,
        "JSON Schema 请求的 json_schema.name 不合规",
        expected="1 到 64 个英文字母、数字、下划线或连字符",
        actual=name,
    )
    expect(
        config.get("strict") is True,
        "没有启用严格 Schema",
        expected="json_schema.strict 为 true",
        actual=config,
    )
    schema = config.get("schema", {})
    assert_equal("使用 JSON 对象承载分类结果", expected="object", actual=schema.get("type"))
    required = schema.get("required")
    expect(
        isinstance(required, list)
        and len(required) == 2
        and "category" in required
        and "evidence" in required,
        "Schema 的 required 要声明两个必填字段",
        expected='包含 "category" 和 "evidence" 各一次的 JSON 数组，顺序不限',
        actual=required,
    )
    expect(
        schema.get("additionalProperties") is False,
        "调用方需要拒绝额外字段",
        expected="additionalProperties 为 false",
        actual=schema,
    )
    properties = schema.get("properties", {})
    assert_equal(
        "工单分类对象只声明两个字段",
        expected={"category", "evidence"},
        actual=set(properties),
    )
    for field in properties:
        assert_equal(
            f"{field} 在 Schema 里应是字符串",
            expected="string",
            actual=properties[field].get("type"),
        )
    categories = properties["category"].get("enum")
    expect(
        isinstance(categories, list)
        and all(isinstance(category, str) for category in categories)
        and set(categories) == {"billing", "access", "other"},
        "Schema 的 category.enum 要列出允许的分类",
        expected='只包含 "billing"、"access" 和 "other" 的 JSON 数组，顺序不限',
        actual=categories,
    )


def test_valid_route(ticket_router: ModuleType) -> None:
    """通过本地校验的分类保留类别和原文证据"""
    for ticket, evidence, category in (
        (TICKET, "无法登录", "access"),
        ("手机无法 登录 ", " 登录 ", "access"),
        ("昨天扣费了两次💳，请核对。", "两次💳", "billing"),
        ("希望新增导出。\n仅需要 CSV。", "导出。\n仅需", "other"),
    ):
        # 不依赖字段顺序、排版，也允许 JSON 中以转义形式出现的 Unicode。
        raw = json.dumps({"evidence": evidence, "category": category}, indent=2)
        result = assert_no_raise(
            partial(ticket_router.parse_route, raw, ticket),
            note=f"有效的 {category} 工单分类应该通过",
            seconds=2,
        )
        assert_equal(
            "返回对象应保留模型给出的类别和工单原文",
            expected=(category, evidence),
            actual=(getattr(result, "category", None), getattr(result, "evidence", None)),
        )


def test_format_errors(ticket_router: ModuleType) -> None:
    """本地校验区分非法 JSON 和字段不合规"""
    samples = (
        ('{"category":"access",', "JSON 格式"),
        (f"```json\n{VALID}\n```", "JSON 格式"),
        ('{"category":"access","evidence":NaN}', "JSON 格式"),
        ('["access","无法登录"]', "字段校验"),
        ("null", "字段校验"),
        ('{"category":"access"}', "字段校验"),
        ('{"evidence":"无法登录"}', "字段校验"),
        ('{"category":"access","evidence":"无法登录","debug":true}', "字段校验"),
        ('{"category":"password","evidence":"无法登录"}', "字段校验"),
        ('{"category":["access"],"evidence":"无法登录"}', "字段校验"),
        ('{"category":"access","evidence":1}', "字段校验"),
        ('{"category":"access","evidence":true}', "字段校验"),
    )
    for raw, kind in samples:
        error = assert_raises(
            ticket_router.OutputError,
            partial(ticket_router.parse_route, raw, TICKET),
            note=f"回复 {raw!r} 应该在本地被拒绝",
            seconds=2,
        )
        expect(
            kind in str(error),
            "错误说明没有指出出错的层",
            expected=f"说明包含「{kind}」",
            actual=str(error),
        )


def test_evidence(ticket_router: ModuleType) -> None:
    """形状合规时仍拒绝空白或编造的工单证据"""
    for evidence in ("", "\t\n", "密码已过期", "无法 登录", "无法登录 "):
        raw = json.dumps({"category": "access", "evidence": evidence}, ensure_ascii=False)
        error = assert_raises(
            ticket_router.OutputError,
            partial(ticket_router.parse_route, raw, f"\t\n{TICKET}"),
            note=f"不能把 {evidence!r} 当作非空白的原文片段",
            seconds=2,
        )
        expect(
            "工单证据" in str(error),
            "这条回复通过了字段校验，错误出在证据",
            expected="说明包含「工单证据」",
            actual=str(error),
        )


class ScriptedSend:
    def __init__(self, *replies: str) -> None:
        self.replies = iter(replies)
        self.requests: list[dict[str, Any]] = []

    def __call__(self, request: dict[str, Any]) -> str:
        self.requests.append(deepcopy(request))
        return next(self.replies, "回复脚本已用完")


def invoke(ticket_router: ModuleType, send: Callable[[dict[str, Any]], str]) -> object:
    return call_within(lambda: ticket_router.classify(TICKET, send), seconds=2)


def test_immediate_success(ticket_router: ModuleType) -> None:
    """第一次输出合规时只调用一次并返回分类"""
    for evidence in ("无法登录", "更新邮箱"):
        send = ScriptedSend(json.dumps({"category": "access", "evidence": evidence}))
        result = invoke(ticket_router, send)
        assert_equal("第一次已通过校验，无需重试", expected=1, actual=len(send.requests))
        assert_equal(
            "第一次请求应发送当前工单和结构约束",
            expected=(ticket_router.build_messages(TICKET), ticket_router.build_response_format()),
            actual=(send.requests[0].get("messages"), send.requests[0].get("response_format")),
        )
        assert_equal(
            "返回校验成功的那份分类",
            expected=("access", evidence),
            actual=(getattr(result, "category", None), getattr(result, "evidence", None)),
        )


def test_repair(ticket_router: ModuleType) -> None:
    """输出校验失败后带原回复和错误原因重试一次"""
    samples = (
        ('{"category":"access"', "JSON 格式"),
        ('{"category":"password","evidence":"无法登录"}', "category"),
        ('{"category":"access","evidence":"密码过期"}', "工单证据"),
    )
    for rejected, hint in samples:
        send = ScriptedSend(rejected, VALID)
        result = invoke(ticket_router, send)
        assert_equal("只需一次修复就能完成分类", expected=2, actual=len(send.requests))
        first, second = send.requests
        original_messages: list[dict[str, str]] = first.get("messages", [])
        messages: list[dict[str, str]] = second.get("messages", [])
        assert_equal(
            "第二次请求应在原历史后追加坏回复和纠错说明两条消息",
            expected=len(original_messages) + 2,
            actual=len(messages),
        )
        assert_equal(
            "上一份坏输出要作为 assistant 消息原样附回",
            expected={"role": "assistant", "content": rejected},
            actual=messages[-2] if len(messages) >= 2 else None,
        )
        feedback = messages[-1] if messages else {}
        expect(
            feedback.get("role") == "user" and hint in feedback.get("content", ""),
            "修复请求需要告诉模型哪里错了",
            expected=f"user 纠错消息包含「{hint}」",
            actual=feedback,
        )
        assert_equal(
            "第二次请求要保留第一轮指令、示例和工单",
            expected=original_messages,
            actual=messages[:-2],
        )
        assert_equal(
            "重试仍使用同一份结构约束",
            expected=first.get("response_format"),
            actual=second.get("response_format"),
        )
        assert_equal(
            "重试通过后应返回校验过的新结果",
            expected=("access", "无法登录"),
            actual=(getattr(result, "category", None), getattr(result, "evidence", None)),
        )


def test_stop_conditions(ticket_router: ModuleType) -> None:
    """两次输出仍不合规则报告失败，调用异常原样传出"""
    samples = (
        ("坏回复", '{"category":"access","evidence":"编造的证据"}', ("工单证据",)),
        ("坏回复", '{"category":"unknown","evidence":"无法登录"}', ("字段校验", "category")),
        ('{"category":"access","evidence":"编造的证据"}', "坏回复", ("JSON 格式",)),
    )
    for first, last, hints in samples:
        send = ScriptedSend(first, last, VALID)
        error = assert_raises(
            ticket_router.ClassificationFailed,
            partial(invoke, ticket_router, send),
            note="两份坏回复不能变成一份可用分类",
        )
        cause = error.__cause__
        if cause is None and not error.__suppress_context__:
            cause = error.__context__
        reasons = [str(error)]
        if cause is not None:
            reasons.append(str(cause))
        expect(
            any(all(hint in reason for hint in hints) for reason in reasons),
            f"重试用完时要报告第二份回复 {last!r} 的校验原因",
            expected=f"异常消息或异常链的原因包含{'、'.join(f'「{hint}」' for hint in hints)}",
            actual=reasons,
        )
        assert_equal("两次都失败后不得再请求模型", expected=2, actual=len(send.requests))

    original = TimeoutError("调用模型超时")
    calls = 0

    def fail(_request: dict[str, Any]) -> str:
        nonlocal calls
        calls += 1
        raise original

    observed = assert_raises(
        TimeoutError, lambda: invoke(ticket_router, fail), note="模型调用异常应交给调用方处理"
    )
    expect(observed is original, "调用异常被替换了", expected="原样抛出异常", actual=observed)
    assert_equal("模型调用异常不属于输出修复", expected=1, actual=calls)

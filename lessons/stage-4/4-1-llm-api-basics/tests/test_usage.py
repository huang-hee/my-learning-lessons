from decimal import Decimal
from functools import partial
from types import ModuleType

from lesson_kit import assert_equal, call_within, explain, import_target, start_mock_llm


def test_estimate(usage: ModuleType) -> None:
    """按 Python 码点计算所有消息正文的输入估算"""
    messages = [
        {"role": "system", "content": "用中文"},
        {"role": "assistant", "content": "OK"},
        {"role": "user", "content": "e\u0301🙂"},
    ]
    assert_equal(
        "三条正文分别是 3、2、3 个码点，把它们加起来",
        expected=8,
        actual=call_within(lambda: usage.estimate_input(messages), seconds=4),
    )
    assert_equal(
        "空消息列表也可以估算，正文码点为零",
        expected=0,
        actual=call_within(lambda: usage.estimate_input([]), seconds=4),
    )


def test_reserve(usage: ModuleType) -> None:
    """将输入估算和输出预留一起与窗口上限比较"""
    for estimated, reserved, window, expected in (
        (600, 400, 1000, True),
        (600, 401, 1000, False),
        (800, 30, 1024, True),
        (900, 0, 899, False),
    ):
        assert_equal(
            f"输入估算 {estimated} 加输出预留 {reserved}，与窗口 {window} 比较",
            expected=expected,
            actual=call_within(partial(usage.fits_context, estimated, reserved, window), seconds=4),
        )


def test_mock_usage(usage: ModuleType) -> None:
    """从模拟模型的流里读出 choices 为空时上报的整次用量"""
    client = import_target("client")
    with start_mock_llm() as mock:
        messages = [{"role": "user", "content": "请回答🙂"}]
        body = client.make_body(messages, include_usage=True, temperature=0.2, reserved_output=10)
        actual = call_within(
            lambda: usage.collect_usage(client.stream_reply(mock, body)), seconds=4
        )
    assert_equal(
        "读到空 choices 时也要读取 usage，三个数字都从服务端带回",
        expected={"prompt_tokens": 5, "completion_tokens": 10, "total_tokens": 15},
        actual=actual,
    )


def test_missing_report(usage: ModuleType) -> None:
    """没有用量报告时返回 None"""
    chunks = [{"choices": [{"delta": {"content": "有文字"}}]}, {"usage": None}]
    for sample in ([], chunks):
        assert_equal(
            "响应里可能只有文字或空的 usage，保留未知用量",
            expected=None,
            actual=call_within(partial(usage.collect_usage, iter(sample)), seconds=4),
        )


def test_reported_zero(usage: ModuleType) -> None:
    """服务端上报为零时保留完整用量"""
    zero = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    assert_equal(
        "报告里的三个零是已知数据",
        expected={"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        actual=call_within(
            lambda: usage.collect_usage(iter([{"usage": zero, "choices": []}])), seconds=4
        ),
    )


def test_repeated_report(usage: ModuleType) -> None:
    """同一次流只取最后一份非空用量快照"""
    older = {"prompt_tokens": 400, "completion_tokens": 3, "total_tokens": 403}
    latest = {"prompt_tokens": 400, "completion_tokens": 9, "total_tokens": 409}
    chunks = [
        {"usage": older, "choices": []},
        {"usage": latest, "choices": []},
        {"usage": latest},
        {"usage": None},
    ]
    assert_equal(
        "读完所有片，保留最后一份非空用量。重复快照不累加，后续 null 不覆盖",
        expected={"prompt_tokens": 400, "completion_tokens": 9, "total_tokens": 409},
        actual=call_within(lambda: usage.collect_usage(iter(chunks)), seconds=4),
    )


def test_cost(usage: ModuleType) -> None:
    """按输入和输出各自的每百万 token 单价计算元金额"""
    for prompt, completion, expected in (
        (1200, 400, Decimal("0.005600")),
        (2, 3, Decimal("0.000028")),
        (400, 1200, Decimal("0.010400")),
        (5, 0, Decimal("0.000010")),
        (0, 5, Decimal("0.000040")),
        (0, 0, Decimal("0")),
    ):
        report = {
            "prompt_tokens": prompt,
            "completion_tokens": completion,
            "total_tokens": prompt + completion,
        }
        actual = call_within(partial(usage.teaching_cost, report), seconds=4)
        if not isinstance(actual, Decimal):
            raise AssertionError(
                explain("费用要以 Decimal 返回", expected="Decimal", actual=type(actual).__name__)
            )
        assert_equal(
            f"输入为 {prompt}、输出为 {completion}，按 (输入 × 2 + 输出 × 8) ÷ 1_000_000 计算",
            expected=expected,
            actual=actual,
        )


def test_unknown_cost(usage: ModuleType) -> None:
    """用量未知时保留未知费用"""
    assert_equal(
        "没有收到用量时继续返回 None",
        expected=None,
        actual=call_within(lambda: usage.teaching_cost(None), seconds=4),
    )

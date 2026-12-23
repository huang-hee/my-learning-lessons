"""3.1 判题：照 JS 直觉翻译的工具函数。每个测试的 docstring 第一行就是判题输出里的要求。"""

import copy
import random
from collections.abc import Callable
from types import ModuleType

from lesson_kit import assert_equal, call_within, explain

# 这些函数都只做几步计算，正确的写法几毫秒就返回；限时只防死循环
LIMIT = 2.0


def run[T](call: Callable[[], T]) -> T:
    return call_within(call, seconds=LIMIT)


def assert_unchanged(note: str, *, before: object, after: object) -> None:
    assert_equal(note, expected=before, actual=after)


def test_merge_result(chat_utils: ModuleType) -> None:
    """merge_settings 返回合并后的设置：overrides 覆盖 defaults，嵌套一层的字典逐项合并"""
    defaults: dict[str, object] = {
        "model": "small",
        "temperature": 0.7,
        "tools": {"search": True, "code": False},
    }
    overrides: dict[str, object] = {"temperature": 0.2, "tools": {"code": True}, "stream": True}
    merged = run(lambda: chat_utils.merge_settings(defaults, overrides))
    assert_equal(
        "merge_settings({'model': 'small', 'temperature': 0.7, 'tools': {'search': True, "
        "'code': False}}, {'temperature': 0.2, 'tools': {'code': True}, 'stream': True})："
        "tools 里没被覆盖的 search 要保留",
        expected={
            "model": "small",
            "temperature": 0.2,
            "tools": {"search": True, "code": True},
            "stream": True,
        },
        actual=merged,
    )
    nested = run(
        lambda: chat_utils.merge_settings(
            {"tools": {"search": True, "flags": {"debug": False, "trace": True}}},
            {"tools": {"flags": {"debug": True}}},
        )
    )
    assert_equal(
        "tools.flags 在更深的一层，覆盖它时替换整个 flags，保留同层没被覆盖的 search",
        expected={"tools": {"search": True, "flags": {"debug": True}}},
        actual=nested,
    )
    replaced = run(lambda: chat_utils.merge_settings({"tools": {"search": True}}, {"tools": None}))
    assert_equal(
        "merge_settings({'tools': {'search': True}}, {'tools': None})：覆盖的值不是字典时整个替换",
        expected={"tools": None},
        actual=replaced,
    )


def test_merge_keeps_inputs(chat_utils: ModuleType) -> None:
    """merge_settings 不改动传入的字典，改动返回的设置也不影响 defaults"""
    models = ["small"]
    defaults: dict[str, object] = {
        "model": "small",
        "tools": {"search": True, "flags": {"debug": False}},
        "models": models,
    }
    overrides: dict[str, object] = {
        "tools": {"search": False, "selected": models},
        "recent": models,
    }
    defaults_before = copy.deepcopy(defaults)
    overrides_before = copy.deepcopy(overrides)
    merged = run(lambda: chat_utils.merge_settings(defaults, overrides))
    assert_unchanged(
        "merge_settings 合并 tools 时改到了 defaults 里的工具设置",
        before=defaults_before,
        after=defaults,
    )
    assert_unchanged("传入的 overrides 不能被改动", before=overrides_before, after=overrides)
    assert_equal(
        "合并后应保留 tools.flags，并包含从 overrides 加入的工具和模型设置",
        expected={
            "model": "small",
            "tools": {"search": False, "flags": {"debug": False}, "selected": ["small"]},
            "models": ["small"],
            "recent": ["small"],
        },
        actual=merged,
    )
    merged["tools"]["flags"]["debug"] = True
    assert_unchanged(
        "改返回值里的 tools.flags.debug 时，defaults 里深层的设置跟着变了",
        before=defaults_before,
        after=defaults,
    )
    merged["tools"]["selected"].append("large")
    assert_unchanged(
        "overrides 的 tools.selected 共用了 defaults 的 models 列表，改返回值也应互不影响",
        before=defaults_before,
        after=defaults,
    )
    merged["recent"].append("medium")
    assert_unchanged(
        "overrides 的 recent 共用了 defaults 的 models 列表，改返回值也应互不影响",
        before=defaults_before,
        after=defaults,
    )
    merged["models"].append("tiny")
    assert_unchanged(
        "改返回值里直接取自 defaults 的 models 列表时，defaults 跟着变了",
        before=defaults_before,
        after=defaults,
    )


def test_append_message(chat_utils: ModuleType) -> None:
    """append_message 不传 history 时每次开始新会话；传了列表（哪怕是空的）就加在它末尾"""
    first = {"role": "user", "content": "会话 A 的第一句"}
    second = {"role": "user", "content": "会话 B 的第一句"}
    run(lambda: chat_utils.append_message(first))
    fresh = run(lambda: chat_utils.append_message(second))
    assert_equal(
        "先调用 append_message(会话 A 的消息)，再调用 append_message(会话 B 的消息)："
        "第二次也没传 history，应当是只有一条消息的新会话",
        expected=[second],
        actual=fresh,
    )

    history: list[dict[str, str]] = []
    returned = run(lambda: chat_utils.append_message(first, history))
    assert_equal(
        "history = []; append_message(消息, history)：消息要加进调用方传入的这个列表",
        expected=[first],
        actual=history,
    )
    assert_equal("append_message 返回加了消息的 history", expected=[first], actual=returned)

    longer = [first]
    run(lambda: chat_utils.append_message(second, longer))
    assert_equal(
        "传入有一条消息的 history，新消息加在末尾",
        expected=[first, second],
        actual=longer,
    )


def test_last_user_text_empty_content(chat_utils: ModuleType) -> None:
    """last_user_text 返回最后一条用户消息的内容，内容是空字符串也照样返回"""
    messages = [
        {"role": "user", "content": "帮我查一下天气"},
        {"role": "assistant", "content": "今天晴"},
        {"role": "user", "content": ""},
        {"role": "assistant", "content": "你好像发了一条空消息"},
    ]
    before = copy.deepcopy(messages)
    text = run(lambda: chat_utils.last_user_text(messages, "（没有消息）"))
    assert_equal(
        "最后一条用户消息的内容是空字符串，它也是一条消息：应当返回 ''，不是 fallback",
        expected="",
        actual=text,
    )
    assert_unchanged("传入的 messages 不能被改动", before=before, after=messages)
    only = run(lambda: chat_utils.last_user_text([{"role": "user", "content": "0"}]))
    assert_equal("内容是 '0' 时返回 '0'", expected="0", actual=only)


def test_last_user_text_fallback(chat_utils: ModuleType) -> None:
    """last_user_text 跳过没有 role 的消息；没有用户消息时返回 fallback"""
    with_tool = [
        {"role": "user", "content": "算一下 2 的 64 次方"},
        {"type": "tool_result", "content": "18446744073709551616"},
    ]
    assert_equal(
        "消息列表里有一条没有 role 的工具结果 {'type': 'tool_result', ...}：跳过它，"
        "返回前面那条用户消息",
        expected="算一下 2 的 64 次方",
        actual=run(lambda: chat_utils.last_user_text(with_tool)),
    )
    assistant_only = [{"role": "assistant", "content": "有什么可以帮你？"}]
    assert_equal(
        "没有用户消息时返回 fallback：last_user_text([助手消息], '（没有消息）')",
        expected="（没有消息）",
        actual=run(lambda: chat_utils.last_user_text(assistant_only, "（没有消息）")),
    )
    assert_equal(
        "last_user_text([]) 不传 fallback 时返回 None",
        expected=None,
        actual=run(lambda: chat_utils.last_user_text([])),
    )


def percent(chat_utils: ModuleType, done: int, total: int) -> Callable[[], object]:
    return lambda: chat_utils.progress_percent(done, total)


def test_progress_percent(chat_utils: ModuleType) -> None:
    """progress_percent 将百分比四舍五入到整数，.5 进位，total 为 0 时返回 0"""
    cases = [
        ((1, 8), 13),  # 12.5
        ((5, 8), 63),  # 62.5
        ((3, 8), 38),  # 37.5
        ((23, 40), 58),  # 57.5
        ((29, 200), 15),  # 14.5
        ((1, 200), 1),  # 0.5
        ((1, 201), 0),  # 略小于 0.5，不能进一
        ((1, 3), 33),
        ((2, 3), 67),
        ((7, 7), 100),
        ((0, 5), 0),
        ((0, 0), 0),
        ((1, 0), 0),
    ]
    for (done, total), expected in cases:
        actual = run(percent(chat_utils, done, total))
        reason = (
            f"{done * 100}/{total} 四舍五入到整数，正好一半时进一"
            if total
            else "total 为 0 时直接返回 0"
        )
        assert_equal(
            f"progress_percent({done}, {total})：{reason}",
            expected=expected,
            actual=actual,
        )
        if type(actual) is not int:
            raise AssertionError(
                explain(
                    f"progress_percent({done}, {total}) 要返回整数",
                    expected=f"int：{expected}",
                    actual=f"{type(actual).__name__}：{actual!r}",
                )
            )


def assert_ranked(note: str, *, expected: list[tuple[str, int]], actual: object) -> None:
    if isinstance(actual, list) and actual != expected:
        pairs = [tuple(item) if isinstance(item, list) else item for item in actual]
        if pairs == expected:
            note = "次数和顺序都对，但每一项要是元组 (工具名, 次数)，返回的是列表 [工具名, 次数]"
    assert_equal(note, expected=expected, actual=actual)


def test_rank_tools(chat_utils: ModuleType) -> None:
    """rank_tools 按调用次数从多到少排，次数相同的按工具名的码点顺序"""
    names = ["fetch", "search", "code", "search", "calc", "fetch", "write", "code", "calc"]
    calls = [{"tool": name} for name in [*names, "search"]]
    before = copy.deepcopy(calls)
    ranked = run(lambda: chat_utils.rank_tools(calls))
    if ranked is None:
        raise AssertionError(
            explain(
                "rank_tools 返回了 None：是不是忘了 return，或者返回了 items.sort(...)？"
                "list.sort 原地排序，自己返回 None，要返回新列表用 sorted",
                expected="排好序的 (工具名, 次数) 列表",
                actual="None",
            )
        )
    assert_ranked(
        "调用顺序 fetch、search、code、search、calc、fetch、write、code、calc、search："
        "search 3 次排第一；calc、code、fetch 都是 2 次，按码点顺序排",
        expected=[("search", 3), ("calc", 2), ("code", 2), ("fetch", 2), ("write", 1)],
        actual=ranked,
    )
    assert_unchanged("传入的 calls 不能被改动", before=before, after=calls)
    assert_ranked(
        "Fetch、fetch、code 各调用一次，保留大小写，先排大写 F，再排小写 c、f",
        expected=[("Fetch", 1), ("code", 1), ("fetch", 1)],
        actual=run(
            lambda: chat_utils.rank_tools([{"tool": name} for name in ("fetch", "code", "Fetch")])
        ),
    )
    # 每次判题随机生成一份调用记录，结果和判题自己数的比
    tools = [random.choice(["calc", "code", "fetch", "Search", "write"]) for _ in range(12)]
    counted = [(name, tools.count(name)) for name in sorted(set(tools))]
    counted.sort(key=lambda item: item[1], reverse=True)
    assert_ranked(
        f"调用顺序 {'、'.join(tools)}：次数多的在前，次数相同的按码点顺序",
        expected=counted,
        actual=run(lambda: chat_utils.rank_tools([{"tool": name} for name in tools])),
    )
    assert_equal(
        "rank_tools([]) 返回空列表", expected=[], actual=run(lambda: chat_utils.rank_tools([]))
    )

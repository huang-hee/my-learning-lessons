import asyncio
import functools
import time
from types import ModuleType

import pytest

from lesson_kit import (
    LessonKitError,
    assert_equal,
    assert_no_raise,
    assert_raises,
    assert_raises_async,
    await_within,
    call_within,
    explain,
    import_target,
)
from lesson_kit._errors import JudgeFailure

# 说明里的路径相对仓库根目录
TOOLS = "packages/lesson-kit-py/tests/fixtures/learner/tools.py"


@pytest.fixture(scope="module")
def tools() -> ModuleType:
    return import_target("tools")


def lines(error: BaseException) -> list[str]:
    return str(error).splitlines()


def test_explain_has_three_parts() -> None:
    assert explain("说明", expected=1, actual="2") == "说明\n期望：1\n实际：2"


def test_assert_equal_shows_repr() -> None:
    assert_equal("相等时不报错", expected=[1], actual=[1])
    with pytest.raises(AssertionError) as caught:
        assert_equal("空字符串和 None 要分得清", expected="", actual=None)
    assert lines(caught.value) == ["空字符串和 None 要分得清", "期望：''", "实际：None"]


def test_call_within_returns_value(tools: ModuleType) -> None:
    assert call_within(lambda: tools.add(1, 2), seconds=1) == 3


@pytest.mark.parametrize("name", ["spin", "nap"])
def test_call_within_times_out_with_location(tools: ModuleType, name: str) -> None:
    started = time.monotonic()
    with pytest.raises(AssertionError) as caught:
        call_within(getattr(tools, name), seconds=0.3)
    assert time.monotonic() - started < 1.5
    text = str(caught.value)
    assert f"{name} 超过 0.3 秒还没返回" in text
    assert "卡在：" in text and "tools.py 第" in text
    assert lines(caught.value)[-2:] == ["期望：0.3 秒内返回", "实际：一直没有返回"]


def test_call_within_reraises_learner_error(tools: ModuleType) -> None:
    with pytest.raises(KeyError):
        call_within(tools.fail, seconds=1)


def test_call_within_rejects_coroutine(tools: ModuleType) -> None:
    with pytest.raises(JudgeFailure, match="你的 echo 写成了 async def"):
        call_within(lambda: tools.echo("a"), seconds=1)

    with pytest.raises(LessonKitError, match="call_within 收到的函数返回了协程"):
        _ = call_within(functools.partial(asyncio.sleep, 0), seconds=1)


async def test_await_within_returns_value(tools: ModuleType) -> None:
    assert await await_within(tools.echo("a"), seconds=1) == "a"


async def test_await_within_times_out_with_location(tools: ModuleType) -> None:
    with pytest.raises(AssertionError) as caught:
        await await_within(tools.wait_forever(), seconds=0.2)
    text = str(caught.value)
    assert "超过 0.2 秒还没完成" in text and "await asyncio.Event().wait()" in text
    assert "取消后" not in text


@pytest.mark.parametrize("name", ["block", "busy"])
async def test_await_within_finds_blocked_loop(tools: ModuleType, name: str) -> None:
    started = time.monotonic()
    with pytest.raises(AssertionError) as caught:
        await await_within(getattr(tools, name)(), seconds=0.2)
    assert time.monotonic() - started < 2
    assert "事件循环被卡住了" in str(caught.value)
    assert "tools.py 第" in str(caught.value)


async def test_await_within_finishes_task_that_swallows_cancel(tools: ModuleType) -> None:
    task = asyncio.ensure_future(tools.stubborn())
    with pytest.raises(AssertionError) as caught:
        await await_within(task, seconds=0.2)
    assert "接住了 CancelledError" in str(caught.value)
    assert task.done()


def test_assert_raises(tools: ModuleType) -> None:
    error = assert_raises(KeyError, tools.fail, note="应当抛出 KeyError")
    assert error.args == ("missing",)
    with pytest.raises(AssertionError) as caught:
        assert_raises(ValueError, tools.fail, note="应当抛出 ValueError")
    assert lines(caught.value)[1:] == [
        "期望：抛出 ValueError",
        f"实际：抛出了 KeyError: 'missing'（{TOOLS} 第 21 行：raise KeyError(\"missing\")）",
    ]
    with pytest.raises(AssertionError) as caught:
        assert_raises((ValueError, TypeError), lambda: tools.add(1, 2), note="应当抛出")
    assert lines(caught.value)[1:] == [
        "期望：抛出 ValueError 或 TypeError",
        "实际：没有抛出异常，返回了 3",
    ]


def test_assert_raises_with_limit(tools: ModuleType) -> None:
    with pytest.raises(AssertionError, match="超过 0.2 秒"):
        assert_raises(ValueError, tools.spin, note="应当抛出", seconds=0.2)


def test_missing_function_is_named(tools: ModuleType) -> None:
    with pytest.raises(AssertionError) as caught:
        assert_raises(ValueError, lambda: tools.parse("x"), note="应当抛出")
    assert lines(caught.value)[0].endswith("tools.py 里没找到 parse：名字拼错了，或者还没写")


async def test_assert_raises_async(tools: ModuleType) -> None:
    error = await assert_raises_async(ValueError, tools.broken(), note="应当抛出", seconds=1)
    assert str(error) == "bad"
    with pytest.raises(AssertionError, match="没有抛出异常，返回了 'a'"):
        await assert_raises_async(ValueError, tools.echo("a"), note="应当抛出")


def test_assert_no_raise(tools: ModuleType) -> None:
    assert assert_no_raise(lambda: tools.add(2, 2), note="不该出错") == 4
    with pytest.raises(AssertionError) as caught:
        assert_no_raise(tools.leave, note="不该退出")
    assert (
        lines(caught.value)[2]
        == f"实际：抛出了 SystemExit: 3（{TOOLS} 第 25 行：raise SystemExit(3)）"
    )


def test_signature_mismatch_is_named(tools: ModuleType) -> None:
    with pytest.raises(AssertionError) as caught:
        assert_raises(ValueError, lambda: tools.truncate("标题很长", 0), note="应当抛出")
    first, where, expected, actual = lines(caught.value)
    assert first == (
        "判题调用你写的函数 truncate 时参数对不上。"
        '判题这样调用：tools.truncate("标题很长", 0)（2 个位置参数）；'
        "你的 truncate 现在接受 truncate(text: str, *, limit: int) -> str"
    )
    assert where.startswith(f"位置：{TOOLS} 第 ")
    assert where.endswith("def truncate(text: str, *, limit: int) -> str:")
    assert expected.startswith("期望：按要求里的签名定义 truncate 的参数")
    assert actual == (
        "实际：抛出了 TypeError: truncate() takes 1 positional argument but 2 were given"
    )


def test_signature_mismatch_through_call_within(tools: ModuleType) -> None:
    with pytest.raises(AssertionError) as caught:
        assert_no_raise(lambda: call_within(lambda: tools.truncate("a", lim=1), seconds=1), note="")
    assert "（1 个位置参数，关键字参数 lim）" in lines(caught.value)[0]


def test_signature_mismatch_multiline_and_indirect(tools: ModuleType) -> None:
    with pytest.raises(AssertionError) as caught:
        assert_no_raise(
            lambda: tools.truncate(
                "a",
                2,
            ),
            note="",
        )
    assert "判题这样调用：tools.truncate('a', 2)（2 个位置参数）；" in lines(caught.value)[0]
    # 判题工具转手调用时，出错的那一行不是判题的调用，不显示
    with pytest.raises(AssertionError) as caught:
        assert_no_raise(functools.partial(tools.truncate, "a", 2), note="", seconds=1)
    assert "判题按要求里的签名传参；你的 truncate 现在接受" in str(caught.value)

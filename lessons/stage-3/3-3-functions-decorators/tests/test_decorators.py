"""3.3 判题：计时和重试装饰器。每个测试的 docstring 第一行就是判题输出里的要求。

时钟和等待都用假的（FakeClock），不等真实时间。可能卡住的调用用 call_within 限时。
"""

import inspect
import math
import re
from collections.abc import Callable, Iterator
from types import ModuleType
from typing import Any, NoReturn
from unicodedata import normalize

import pytest
from lesson_kit import assert_raises, call_within, explain

type Decorate = Callable[[Callable[..., Any]], Callable[..., Any]]

# 停不下来的重试最多调用这么多次，之后让被装饰的函数正常返回，重试随之结束
CAP = 10
LIMIT = 3  # 正确的实现都是瞬间返回；卡住（比如真的 sleep 了很久）时 3 秒内给出说明

# 判题里被装饰的函数抛出的异常都记在这里，用来区分「原函数抛的」和「被测代码自己出错」
RAISED: list[BaseException] = []

CLOCK_NOTE = (
    "耗时要用传入的 clock 计算：调用前取一次 clock()，结束后再取一次，相减。"
    "判题传的是假时钟，用 time.perf_counter() 量出来的是真实时间，对不上"
)
SLEEP_NOTE = (
    "等待要用传入的 sleep（判题传的是假的，不真等）：第 k 次失败后等 delays[k-1] 秒，"
    "delays 不够长时沿用最后一个，为空时不调用 sleep"
)
# 按完整词段取数，避免把 13、十三、3.5 或 twenty-three 的一部分当成 3。
COUNT_TOKENS = re.compile(
    r"(?:[+-]|\.(?=\d))?[a-z\d]+(?:[.-][a-z\d]+|(?<=\d)[,_]\d+)*"
    r"|[〇零一二两兩三四五六七八九十百千万萬亿億点點]+"
)
COUNT_FORMS = {2: {"2", "二", "两", "兩", "two"}, 3: {"3", "三", "three"}}


@pytest.fixture(autouse=True)
def clear_raised() -> Iterator[None]:
    RAISED.clear()
    yield
    RAISED.clear()


def raise_ours(error: BaseException) -> NoReturn:
    RAISED.append(error)
    raise error


def fail(note: str, *, expected: object, actual: object) -> NoReturn:
    raise AssertionError(explain(note, expected=expected, actual=actual)) from None


class FakeClock:
    """假时钟：clock() 返回 now；sleep(秒数) 记下来并把 now 往后拨，不真等。"""

    def __init__(self) -> None:
        self.now = 1000.0
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


class Flaky:
    """前 failures 次调用抛出 error_type，之后返回 "ok"。calls 记录调用了几次。

    被装饰的是 send 这个真正的函数：装饰器里读 func.__name__ 等属性、用 functools.wraps 都照常工作。
    """

    def __init__(self, failures: int, error_type: type[BaseException] = ConnectionError) -> None:
        self.failures = failures
        self.error_type = error_type
        self.calls = 0

        def send() -> str:
            """发送一次请求。"""
            self.calls += 1
            if self.calls <= self.failures:
                raise_ours(self.error_type(f"第 {self.calls} 次失败"))
            return "ok"

        self.send = send


def no_wait(seconds: float) -> None:
    pass


def ours(error: BaseException) -> bool:
    """异常是判题里的函数抛出的，或者是由它引起的（raise ... from、在 except 里又抛出）。"""
    return any(
        candidate is raised
        for candidate in (error, error.__cause__, error.__context__)
        for raised in RAISED
    )


def outcome(call: Callable[[], object]) -> tuple[str, object]:
    """调用 call，返回 ("返回", 返回值) 或 ("抛出", 异常)。KeyboardInterrupt 也在这里接住。

    被测代码自己出错（比如下标越界）时原样抛出，由判题插件指出出错的那一行。
    """
    try:
        return "返回", call()
    except BaseException as error:
        if not ours(error) and not isinstance(error, KeyboardInterrupt):
            raise
        return "抛出", error


def shown(result: tuple[str, object]) -> str:
    kind, value = result
    if kind == "抛出" and isinstance(value, BaseException):
        return f"抛出了 {type(value).__name__}({str(value)!r})"
    return f"返回了 {value!r}"


def reject_no_retry(calls: int, result: tuple[str, object], error_name: str) -> None:
    """被装饰的函数只被调用了一次就把 on 里的异常抛了出来：retry 根本没有重试。

    几条要求都依赖「会重试」，用同一段说明，判题输出会把它们合并。
    """
    if calls == 1 and result[0] == "抛出":
        fail(
            f"retry 没有重试：被装饰的函数第 1 次抛出 {error_name}（在 on 里），"
            "retry 没有再调用它，直接把异常抛给了调用方",
            expected="抛出 on 里的异常后再调用，直到成功或次数用完",
            actual=f"只调用了 1 次就抛出了 {error_name}",
        )


def reject_no_report(reports: list[tuple[str, float]]) -> None:
    """timed 一次都没调用 report：几条要求共用这段说明。"""
    if not reports:
        fail(
            "timed 没有调用 report：被装饰的函数执行完后，要调用 report(函数名, 耗时秒数)",
            expected="每次调用结束时调用一次 report",
            actual="report 一次都没被调用",
        )


# ---- timed ----


def test_timed_reports(decorators: ModuleType) -> None:
    """timed 用传入的 clock 计时，把函数名和耗时交给 report，函数出错时也上报"""
    clock = FakeClock()
    reports: list[tuple[str, float]] = []

    record: Decorate = decorators.timed(
        lambda name, seconds: reports.append((name, seconds)), clock=clock
    )

    @record
    def summarize(text: str) -> str:
        clock.advance(0.25)
        return text[:2]

    call_within(lambda: summarize("你好世界"), seconds=LIMIT)
    reject_no_report(reports)
    name, seconds = reports[0]
    if name != "summarize":
        fail(
            "report 的第一个参数是被装饰函数的名字（func.__name__）",
            expected="'summarize'",
            actual=repr(name),
        )
    if not math.isclose(seconds, 0.25, abs_tol=1e-9):
        fail(
            CLOCK_NOTE,
            expected="report('summarize', 0.25)：假时钟在这次调用里走了 0.25 秒",
            actual=f"report({name!r}, {seconds!r})",
        )
    if len(reports) != 1:
        fail("调用一次只上报一次", expected="1 次", actual=f"{len(reports)} 次：{reports}")

    original = ValueError("出错了")

    @record
    def broken() -> None:
        clock.advance(0.5)
        raise_ours(original)

    result = call_within(lambda: outcome(broken), seconds=LIMIT)
    if result[0] != "抛出" or result[1] is not original:
        fail(
            "timed 上报后要把原来的异常抛给调用方",
            expected="抛出原来那个 ValueError('出错了')",
            actual=shown(result),
        )
    if len(reports) != 2:
        fail(
            "函数抛出异常时也要上报耗时：上报写在 finally 里，正常返回和出错都会执行",
            expected="broken() 抛出 ValueError，同时调用 report('broken', 0.5)",
            actual=f"{shown(result)}，本次上报了 {reports[1:]}",
        )
    if not (reports[1][0] == "broken" and math.isclose(reports[1][1], 0.5, abs_tol=1e-9)):
        fail(
            "出错时上报的也应该是函数名和这次调用的耗时",
            expected="report('broken', 0.5)",
            actual=f"report{reports[1]!r}",
        )


# ---- 两个装饰器共同的要求 ----


def test_pass_through(decorators: ModuleType) -> None:
    """装饰函数和方法都可以，参数、返回值和异常原样传递"""
    check_pass_through("timed", decorators.timed(lambda name, seconds: None))
    check_pass_through("retry", decorators.retry(times=3, on=(ConnectionError,), sleep=no_wait))


def check_pass_through(label: str, decorate: Decorate) -> None:

    def build(prefix: str, count: int = 1, *, sep: str) -> str:
        return sep.join([prefix] * count)

    decorated = decorate(build)
    result = call_within(lambda: outcome(lambda: decorated("ab", 2, sep="-")), seconds=LIMIT)
    if result != ("返回", "ab-ab"):
        fail(
            f"被 {label} 装饰后，build('ab', 2, sep='-') 的参数要原样传给原函数，"
            "返回值原样交回：包装函数写成 def wrapper(*args, **kwargs)，"
            "调用 func(*args, **kwargs) 并 return 它的结果",
            expected="返回了 'ab-ab'",
            actual=shown(result),
        )

    original = KeyError("session-42")

    def lookup() -> None:
        raise_ours(original)

    result = call_within(lambda: outcome(decorate(lookup)), seconds=LIMIT)
    if result[0] != "抛出" or result[1] is not original:
        fail(
            f"被 {label} 装饰的函数抛出的异常要原样传给调用方，不能换成别的异常或吞掉",
            expected="抛出原来那个 KeyError('session-42')",
            actual=shown(result),
        )

    class Session:
        def __init__(self) -> None:
            self.title = "旧标题"

        @decorate
        def rename(self, title: str) -> str:
            self.title = title
            return self.title

    session = Session()
    result = call_within(lambda: outcome(lambda: session.rename("新标题")), seconds=LIMIT)
    if result != ("返回", "新标题") or session.title != "新标题":
        fail(
            f"{label} 用在方法上时，self 也要传给原方法：包装函数用 *args 接收全部位置参数，"
            "self 就是第一个",
            expected="session.rename('新标题') 返回了 '新标题'",
            actual=shown(result),
        )


# ---- retry ----


def test_retry_waits(decorators: ModuleType) -> None:
    """retry 遇到 on 里的异常（含子类）时用传入的 sleep 按 delays 等待再重试，成功就返回"""
    clock = FakeClock()
    flaky = Flaky(failures=3)
    decorated = decorators.retry(
        times=4, on=(ConnectionError,), delays=(0.1, 0.5), sleep=clock.sleep
    )(flaky.send)
    result = call_within(lambda: outcome(decorated), seconds=LIMIT)
    reject_no_retry(flaky.calls, result, "ConnectionError")
    if flaky.calls != 4 or result != ("返回", "ok"):
        fail(
            "times=4：前 3 次抛出 ConnectionError，第 4 次成功，应该返回第 4 次的结果",
            expected="调用 4 次，返回了 'ok'",
            actual=f"调用了 {flaky.calls} 次，{shown(result)}",
        )
    if clock.sleeps != [0.1, 0.5, 0.5]:
        fail(
            SLEEP_NOTE,
            expected="sleep(0.1)、sleep(0.5)、sleep(0.5)",
            actual=f"sleep 收到 {clock.sleeps}",
        )

    flaky = Flaky(failures=1)
    decorated = decorators.retry(times=2, on=(ConnectionError,), sleep=clock.sleep)(flaky.send)
    clock.sleeps.clear()
    result = call_within(lambda: outcome(decorated), seconds=LIMIT)
    if flaky.calls != 2 or result != ("返回", "ok") or clock.sleeps:
        fail(
            "没传 delays（默认是空的）时直接重试，不等待，也不能因为 delays 是空的而出错",
            expected="第 2 次调用返回了 'ok'，不调用 sleep",
            actual=f"调用了 {flaky.calls} 次，{shown(result)}，sleep 收到 {clock.sleeps}",
        )

    # TimeoutError 是 OSError 的子类：和 except 一样，on 里的类型也包括它的子类
    flaky = Flaky(failures=1, error_type=TimeoutError)
    decorated = decorators.retry(times=2, on=(OSError,), sleep=no_wait)(flaky.send)
    result = call_within(lambda: outcome(decorated), seconds=LIMIT)
    if flaky.calls != 2 or result != ("返回", "ok"):
        fail(
            "on=(OSError,) 时，它的子类 TimeoutError 也要重试，和 except OSError 能接住 "
            "TimeoutError 一样：用 except on 或 isinstance 判断，不要比较 type(error)",
            expected="第 2 次调用返回了 'ok'",
            actual=f"调用了 {flaky.calls} 次，{shown(result)}",
        )


def test_retry_only_listed(decorators: ModuleType) -> None:
    """不在 on 里的异常（包括 KeyboardInterrupt）不重试，立即原样抛出"""
    clock = FakeClock()
    flaky = Flaky(failures=5, error_type=ValueError)
    decorated = decorators.retry(times=3, on=(ConnectionError,), sleep=clock.sleep)(flaky.send)
    result = call_within(lambda: outcome(decorated), seconds=LIMIT)
    if flaky.calls != 1 or result[0] != "抛出" or result[1] is not RAISED[-1]:
        fail(
            "on=(ConnectionError,) 时，ValueError 多半是代码或数据的问题，再试也一样，"
            "应该第 1 次就抛给调用方",
            expected="调用 1 次，抛出原来那个 ValueError",
            actual=f"调用了 {flaky.calls} 次，{shown(result)}",
        )
    if clock.sleeps:
        fail(
            "不重试的异常也不用等待",
            expected="不调用 sleep",
            actual=f"sleep 收到 {clock.sleeps}",
        )

    flaky = Flaky(failures=5, error_type=KeyboardInterrupt)
    decorated = decorators.retry(times=3, on=(Exception,), sleep=clock.sleep)(flaky.send)
    result = call_within(lambda: outcome(decorated), seconds=LIMIT)
    if flaky.calls != 1 or result[0] != "抛出" or result[1] is not RAISED[-1] or clock.sleeps:
        fail(
            "用户按了 Ctrl+C（KeyboardInterrupt）要马上停下。它不是 Exception 的子类，"
            "on=(Exception,) 也不包括它：不要写不带类型的 except: 或 except BaseException",
            expected="调用 1 次，抛出原来那个 KeyboardInterrupt，不调用 sleep",
            actual=f"调用了 {flaky.calls} 次，{shown(result)}，sleep 收到 {clock.sleeps}",
        )


def test_retry_gives_up(decorators: ModuleType) -> None:
    """次数用完后抛出最后一次的异常，附注里写明共尝试了几次"""
    three_attempt_notes = check_retry_gives_up(decorators, 3)
    two_attempt_notes = check_retry_gives_up(decorators, 2)
    if three_attempt_notes == two_attempt_notes:
        fail(
            "尝试次数不同时，附注也要跟着实际次数变化。给 error.add_note(...) 的文字里用上计次变量",
            expected="times=3 时写明共尝试 3 次，times=2 时写明共尝试 2 次",
            actual=f"两次的附注都是 {list(three_attempt_notes)}",
        )


def check_retry_gives_up(decorators: ModuleType, times: int) -> tuple[str, ...]:
    raised: list[ConnectionError] = []

    def always_fails() -> str:
        if len(raised) >= CAP:
            return "停不下来"
        error = ConnectionError(f"第 {len(raised) + 1} 次连接失败")
        raised.append(error)
        raise_ours(error)

    decorated = decorators.retry(times=times, on=(ConnectionError,), sleep=no_wait)(always_fails)
    result = call_within(lambda: outcome(decorated), seconds=LIMIT)
    reject_no_retry(len(raised), result, "ConnectionError")
    if len(raised) != times:
        fail(
            f"times={times} 表示一共调用 {times} 次（第 1 次加上 {times - 1} 次重试）",
            expected=f"调用 {times} 次",
            actual=f"调用了 {len(raised)} 次，{shown(result)}",
        )
    error = result[1]
    if result[0] != "抛出" or error is not raised[-1]:
        fail(
            "次数用完后，抛出最后一次的那个异常本身（在 except 里写 raise），不能把异常当作返回值",
            expected=f"抛出 ConnectionError({str(raised[-1])!r})",
            actual=shown(result),
        )
    notes: list[str] = getattr(error, "__notes__", [])
    tokens = {
        token
        for note in notes
        if isinstance(note, str)
        for token in COUNT_TOKENS.findall(normalize("NFKC", note).casefold())
    }
    if not COUNT_FORMS[times].intersection(tokens):
        fail(
            "抛出前用 error.add_note(...) 写明总尝试次数，记得把第一次也算进去。"
            "可以用独立的阿拉伯数字、中文数字或英文数词",
            expected=f"附注写明一共尝试了 {times} 次，例如「总共试了 {times} 次」",
            actual=f"附注是 {notes}" if notes else "没有附注",
        )
    return tuple(notes)


def test_retry_independent(decorators: ModuleType) -> None:
    """每次调用各自从头计次，同一个 retry(...) 装饰几个函数也互不影响"""
    policy = decorators.retry(times=3, on=(ConnectionError,), sleep=no_wait)
    first, second = Flaky(failures=3), Flaky(failures=2)
    load_first, load_second = policy(first.send), policy(second.send)

    result = call_within(lambda: outcome(load_first), seconds=LIMIT)
    reject_no_retry(first.calls, result, "ConnectionError")
    if first.calls != 3 or result[0] != "抛出" or result[1] is not RAISED[-1]:
        fail(
            "times=3：第一次调用的 3 次尝试都失败，应该抛出最后一次的异常",
            expected="调用 3 次，抛出最后一次的 ConnectionError",
            actual=f"调用了 {first.calls} 次，{shown(result)}",
        )

    first.failures = 2  # 后续调用先失败 2 次，第 3 次成功
    for invocation in (2, 3):
        first.calls = 0
        result = call_within(lambda: outcome(load_first), seconds=LIMIT)
        if first.calls != 3 or result != ("返回", "ok"):
            fail(
                "同一个函数的上一次调用已经结束，这一次要重新开始数。"
                "把记次数的变量放进包装函数里，每次调用从 1 开始数",
                expected=f"第 {invocation} 次调用尝试 3 次，返回了 'ok'",
                actual=f"第 {invocation} 次调用尝试了 {first.calls} 次，{shown(result)}",
            )

    result = call_within(lambda: outcome(load_second), seconds=LIMIT)
    if second.calls != 3 or result != ("返回", "ok"):
        fail(
            "同一个 policy = retry(...) 装饰的另一个函数只试了很少几次就放弃了：记次数的变量放在了"
            "最外层，被这个 policy 装饰的所有函数共享。放进包装函数里，每次调用从 1 开始数",
            expected="另一个函数同样试 3 次，返回了 'ok'",
            actual=f"只试了 {second.calls} 次，{shown(result)}",
        )
    check_nested(decorators)
    check_recursive(decorators)
    check_interleaved(decorators)


SHARED = (
    "每次调用开头把它重置成 1 也不行。把 attempt 写成包装函数 wrapper 里的局部变量，"
    "不用 global 和 nonlocal"
)


def check_nested(decorators: ModuleType) -> None:
    """一个被装饰的函数里，调用另一个被同一个 policy 装饰的函数。"""
    policy: Decorate = decorators.retry(times=3, on=(ConnectionError,), sleep=no_wait)
    calls = {"inner": 0, "outer": 0}

    @policy
    def inner() -> str:
        calls["inner"] += 1
        if calls["inner"] % 2 == 1:  # 每次都要试第 2 次才成功
            raise_ours(ConnectionError("里层失败"))
        return "ok"

    @policy
    def outer() -> str:
        calls["outer"] += 1
        if calls["outer"] >= CAP:
            return "停不下来"
        inner()
        raise_ours(ConnectionError("外层失败"))

    result = call_within(lambda: outcome(outer), seconds=LIMIT)
    if calls["outer"] != 3 or result[0] != "抛出":
        fail(
            "被装饰的 outer 里调用了另一个被装饰的 inner，inner 重试时改动了 outer 的次数："
            f"两次调用用的是同一个记次数的变量。{SHARED}",
            expected="times=3：outer 一直失败，调用 3 次后抛出最后一次的 ConnectionError",
            actual=f"outer 调用了 {calls['outer']} 次，{shown(result)}"
            + ("（判题在这里喊停，否则会一直重试）" if calls["outer"] >= CAP else ""),
        )


def check_recursive(decorators: ModuleType) -> None:
    """被装饰的函数调用自己：同一个包装函数有两次调用同时没结束。"""
    policy: Decorate = decorators.retry(times=3, on=(ConnectionError,), sleep=no_wait)
    calls = {"outer": 0}

    @policy
    def walk(depth: int) -> str:
        if depth == 0:
            return "到底了"
        calls["outer"] += 1
        if calls["outer"] >= CAP:
            return "停不下来"
        walk(depth - 1)
        raise_ours(ConnectionError("外层失败"))

    result = call_within(lambda: outcome(lambda: walk(1)), seconds=LIMIT)
    if calls["outer"] != 3 or result[0] != "抛出":
        fail(
            "被装饰的函数 walk 调用了自己，里面那次调用改动了外面那次的次数："
            f"记次数的变量放在了包装函数外面。{SHARED}",
            expected="times=3：walk(1) 一直失败，调用 3 次后抛出最后一次的 ConnectionError",
            actual=f"walk(1) 调用了 {calls['outer']} 次，{shown(result)}"
            + ("（判题在这里喊停，否则会一直重试）" if calls["outer"] >= CAP else ""),
        )


def check_interleaved(decorators: ModuleType) -> None:
    """一次调用等待重试时，同一个函数的另一次调用开始并结束，相当于两个线程交替执行。"""
    calls = {"a": 0, "b": 0}
    results: list[tuple[str, object]] = []

    def sleep(seconds: float) -> None:
        if calls["b"] == 0:
            results.append(outcome(lambda: load("b")))

    policy: Decorate = decorators.retry(times=3, on=(ConnectionError,), delays=(0.1,), sleep=sleep)

    @policy
    def load(name: str) -> str:
        calls[name] += 1
        if calls[name] <= 2:
            raise_ours(ConnectionError(f"{name} 失败"))
        return name

    results.append(call_within(lambda: outcome(lambda: load("a")), seconds=LIMIT))
    if results != [("返回", "b"), ("返回", "a")]:
        fail(
            "load('a') 等待重试时，load('b') 开始执行，用掉了 load('a') 的次数。"
            f"多个请求同时调用同一个函数时就是这样。{SHARED}",
            expected="两次调用各自试 3 次，都成功",
            actual=f"load('a') 试了 {calls['a']} 次，load('b') 试了 {calls['b']} 次；"
            + "；".join(shown(result) for result in results),
        )


def test_retry_keyword_only(decorators: ModuleType) -> None:
    """retry 的参数只能按关键字传"""
    assert_raises(
        TypeError,
        lambda: decorators.retry(3, (ConnectionError,)),
        note="retry(3, (ConnectionError,)) 看不出 3 是次数还是秒数，应该报错，"
        "逼调用方写成 retry(times=3, on=(ConnectionError,))：参数列表以 * 开头",
    )


# ---- functools.wraps ----


def test_keeps_metadata(decorators: ModuleType) -> None:
    """装饰后的函数保留原函数的名字、说明和签名，__wrapped__ 指向原函数"""

    def rename_session(session_id: str, title: str, *, notify: bool = False) -> bool:
        """修改会话标题，成功时返回 True。"""
        return True

    decorators_to_check: list[tuple[str, Callable[[Callable[..., Any]], Any]]] = [
        ("timed", decorators.timed(lambda name, seconds: None)),
        ("retry", decorators.retry(times=2, on=(ConnectionError,), sleep=no_wait)),
    ]
    for label, decorate in decorators_to_check:
        decorated = decorate(rename_session)
        problems = []
        name = getattr(decorated, "__name__", None)
        if name != "rename_session":
            problems.append(f"__name__ 是 {name!r}")
        doc = getattr(decorated, "__doc__", None)
        if doc != rename_session.__doc__:
            problems.append(f"__doc__ 是 {doc!r}")
        try:
            signature = str(inspect.signature(decorated))
        except (TypeError, ValueError):
            signature = "（读不出来）"
        if signature != str(inspect.signature(rename_session)):
            problems.append(f"签名是 {signature}")
        if getattr(decorated, "__wrapped__", None) is not rename_session:
            problems.append("没有 __wrapped__，找不到原函数")
        if problems:
            fail(
                f"被 {label} 装饰后的函数要带上原函数的名字、说明和签名，"
                "并能用 __wrapped__ 找到原函数：用 __name__ 的日志、help() "
                "和按签名工作的库（如 FastAPI、pytest）靠这些认出它。"
                "给包装函数加上 @functools.wraps(func)",
                expected="__name__ 是 'rename_session'，说明、签名和原函数相同，"
                "__wrapped__ 是原函数",
                actual="；".join(problems),
            )


# ---- 叠加 ----


def test_stacked(decorators: ModuleType) -> None:
    """make_model_caller：每次调用只上报一次耗时，包含全部重试和等待"""
    check_stacked(decorators, succeeds=True)
    check_stacked(decorators, succeeds=False)


def check_stacked(decorators: ModuleType, *, succeeds: bool) -> None:
    clock = FakeClock()
    reports: list[tuple[str, float]] = []
    events: list[tuple[str, str | float]] = []
    errors: list[ConnectionError] = []

    def send(prompt: str) -> str:
        events.append(("send", prompt))
        clock.advance(0.2)
        if len(errors) < (2 if succeeds else CAP):
            error = ConnectionError("连接被重置")
            errors.append(error)
            raise_ours(error)
        return "你好"

    def sleep(seconds: float) -> None:
        events.append(("sleep", seconds))
        clock.sleep(seconds)

    call_model = decorators.make_model_caller(
        send,
        report=lambda name, seconds: reports.append((name, seconds)),
        clock=clock,
        sleep=sleep,
    )
    result = call_within(lambda: outcome(lambda: call_model("在吗")), seconds=LIMIT)
    reject_no_retry(len(errors), result, "ConnectionError")
    if succeeds:
        if result != ("返回", "你好"):
            hint = ""
            if result[0] == "返回" and callable(result[1]):
                hint = (
                    "。返回了函数对象，检查 make_model_caller 里是否写了 "
                    "@timed(report, clock=clock)"
                )
            fail(
                "前 2 次发送抛出 ConnectionError，第 3 次成功，call_model 应该返回第 3 次的回复"
                + hint,
                expected="返回了 '你好'",
                actual=shown(result),
            )
    elif len(errors) != 3 or result[0] != "抛出" or result[1] is not errors[-1]:
        fail(
            "3 次发送都失败时，call_model 要把最后一次的异常抛给调用方",
            expected="发送 3 次，抛出最后一次的 ConnectionError",
            actual=f"失败了 {len(errors)} 次，{shown(result)}",
        )

    expected_events = [
        ("send", "在吗"),
        ("sleep", 0.5),
        ("send", "在吗"),
        ("sleep", 1.0),
        ("send", "在吗"),
    ]
    if events != expected_events:
        fail(
            "每次都要把原来的 prompt 交给 send，前两次失败后分别调用 sleep(0.5) 和 sleep(1.0)",
            expected="send('在吗')、sleep(0.5)、send('在吗')、sleep(1.0)、send('在吗')",
            actual="、".join(f"{name}({value!r})" for name, value in events) or "没有调用",
        )

    # 3 次发送各 0.2 秒，中间等了 0.5 秒和 1.0 秒
    total = 0.2 * 3 + 0.5 + 1.0
    durations = [round(seconds, 6) for _, seconds in reports]
    if succeeds:
        reject_no_report(reports)
    elif not reports:
        fail(
            "重试用完后，call_model 抛出异常前也要上报这一次调用的总耗时",
            expected=f"report('call_model', {total:g})",
            actual="report 一次都没被调用",
        )
    if len(reports) != 1:
        fail(
            "一次 call_model 调用应该只上报一次，耗时从第一次发送开始算到拿到回复，"
            "包括中间的等待。上报了好几次、每次只有一小段，说明 timed 包在了 retry 里面，"
            "只量到单次尝试：写在上面的装饰器在最外层",
            expected=f"上报 1 次，耗时 {total:g} 秒",
            actual=f"上报 {len(reports)} 次，耗时分别是 {durations}",
        )
    name, seconds = reports[0]
    if name != "call_model" or not math.isclose(seconds, total, abs_tol=1e-9):
        fail(
            "call_model 每次结束都要上报函数名和总耗时，包括所有发送和等待",
            expected=f"report('call_model', {total:g})",
            actual=f"report({name!r}, {durations[0]:g})",
        )

"""在子进程里跑一节迷你课的判题，检查 JUnit 报告里的要求和失败说明。"""

import json
import os
import sys
import threading
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from textwrap import dedent

import pytest

from lesson_kit import _memory

PYPROJECT = """
[tool.pytest.ini_options]
asyncio_mode = "auto"
asyncio_default_fixture_loop_scope = "function"
timeout = 30
"""

CONFTEST = """
from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def mod() -> ModuleType:
    return import_target("mod")
"""

TESTS = '''
from types import ModuleType

from lesson_kit import assert_equal


def test_value(mod: ModuleType) -> None:
    """value 返回 1"""
    assert_equal("value 应当返回 1", expected=1, actual=mod.value())


def test_plain_assert(mod: ModuleType) -> None:
    """普通的 assert 原样交给 pytest"""
    assert mod.value() == 2


def test_missing(mod: ModuleType) -> None:
    """取一个不存在的函数"""
    mod.nothing()
'''

GOOD = """
def value() -> int:
    return 1
"""


@dataclass
class Case:
    name: str
    passed: bool
    message: str
    body: str


@dataclass
class Run:
    cases: dict[str, Case]
    stdout: str
    stderr: str
    seconds: float


def judge(pytester: pytest.Pytester, module: str, tests: str = TESTS) -> Run:
    pytester.makefile(".toml", pyproject=PYPROJECT)
    (pytester.path / "solution").mkdir(exist_ok=True)
    (pytester.path / "solution" / "mod.py").write_text(dedent(module), encoding="utf-8")
    (pytester.path / "tests").mkdir(exist_ok=True)
    (pytester.path / "tests" / "conftest.py").write_text(CONFTEST, encoding="utf-8")
    (pytester.path / "tests" / "test_mod.py").write_text(dedent(tests), encoding="utf-8")
    started = time.monotonic()
    result = pytester.runpytest_subprocess(
        "-c", "pyproject.toml", "tests", "--junitxml", "report.xml", "-p", "no:cacheprovider"
    )
    seconds = time.monotonic() - started
    cases: dict[str, Case] = {}
    for testcase in ET.parse(pytester.path / "report.xml").getroot().iter("testcase"):
        names = [p.get("value", "") for p in testcase.iter("property")]
        problems = [*testcase.iter("failure"), *testcase.iter("error")]
        problem = problems[0] if problems else None
        name = names[0] if names else testcase.get("name", "")
        cases[name] = Case(
            name,
            problem is None,
            problem.get("message", "") if problem is not None else "",
            (problem.text or "") if problem is not None else "",
        )
    return Run(cases, result.stdout.str(), result.stderr.str(), seconds)


@pytest.fixture(autouse=True)
def no_target(monkeypatch: pytest.MonkeyPatch) -> None:
    # 迷你课直接测课程目录下的 solution
    monkeypatch.delenv("LESSON_TARGET", raising=False)


def test_requirements_and_explanations(pytester: pytest.Pytester) -> None:
    run = judge(pytester, GOOD)
    assert set(run.cases) == {"value 返回 1", "普通的 assert 原样交给 pytest", "取一个不存在的函数"}
    assert run.cases["value 返回 1"].passed
    # 判题测试里的普通 assert 不改写，lesson-cli 认得 pytest 的写法
    assert "assert 1 == 2" in run.cases["普通的 assert 原样交给 pytest"].message
    missing = run.cases["取一个不存在的函数"]
    first, expected, actual = missing.message.splitlines()
    # 迷你课在临时目录里，不在仓库里，路径原样显示
    assert first.endswith("solution/mod.py 里没找到 nothing：名字拼错了，或者还没写")
    assert expected.startswith("期望：") and expected.endswith("solution/mod.py 里定义了 nothing")
    assert actual == "实际：没有 nothing"
    assert "Traceback" not in missing.body
    # 原始调用栈只在 pytest 自己的输出里
    assert "lesson-kit：原始调用栈" in run.stdout


def test_syntax_error_in_setup(pytester: pytest.Pytester) -> None:
    run = judge(pytester, "def value() -> int\n    return 1\n")
    case = run.cases["value 返回 1"]
    assert not case.passed
    lines = case.message.splitlines()
    assert lines[0].startswith('failed on setup with "') and lines[0].endswith(
        "有语法错误，Python 没法读懂这个文件"
    )
    assert lines[1].startswith("位置：") and lines[1].endswith("第 1 行：def value() -> int")
    assert lines[2:] == ["期望：代码能被 Python 解析", "实际：SyntaxError: expected ':'", '"']
    # 三条要求是同一个原因
    assert len({c.message for c in run.cases.values()}) == 1


def test_learner_exception(pytester: pytest.Pytester) -> None:
    run = judge(pytester, "def value() -> int:\n    return {}['x']\n")
    lines = run.cases["value 返回 1"].message.splitlines()
    assert lines[0] == "你的代码抛出了 KeyError（字典里没有这个键），用例没能跑完"
    assert lines[1].endswith("solution/mod.py 第 2 行：return {}['x']")
    assert lines[3] == "实际：抛出了 KeyError: 'x'"


def test_task_that_ignores_cancel_does_not_hang(pytester: pytest.Pytester) -> None:
    module = """
        import asyncio

        async def stubborn() -> None:
            while True:
                try:
                    await asyncio.sleep(60)
                except asyncio.CancelledError:
                    pass

        def value() -> int:
            return 1
    """
    tests = '''
        import asyncio

        async def test_background(mod) -> None:
            """后台任务"""
            asyncio.create_task(mod.stubborn())
            await asyncio.sleep(0)

        def test_after(mod) -> None:
            """后面的用例照常运行"""
            assert mod.value() == 1
    '''
    run = judge(pytester, module, tests)
    assert run.seconds < 15
    assert (
        run.cases["后台任务"]
        .message.splitlines()[0]
        .startswith('failed on teardown with "用例结束后关闭事件循环时，被测代码创建的任务取消后')
    )
    assert run.cases["后面的用例照常运行"].passed


def test_lingering_thread_does_not_block_exit(pytester: pytest.Pytester) -> None:
    module = """
        import threading
        import time

        def value() -> int:
            threading.Thread(target=time.sleep, args=(60,), name="learner-worker").start()
            return 1
    """
    tests = '''
        def test_value(mod) -> None:
            """value 返回 1"""
            assert mod.value() == 1
    '''
    run = judge(pytester, module, tests)
    assert run.seconds < 15
    assert run.cases["value 返回 1"].passed
    assert "1 个线程还没结束（learner-worker）" in run.stderr


def test_large_output_is_trimmed(pytester: pytest.Pytester) -> None:
    module = """
        def value() -> int:
            for index in range(100_000):
                print("line", index)
            return 0
    """
    tests = '''
        def test_value(mod) -> None:
            """value 返回 1"""
            assert mod.value() == 1
    '''
    run = judge(pytester, module, tests)
    assert "line 99999" in run.stdout
    assert "line 100\n" not in run.stdout
    assert "个字符已省略" in run.stdout


def test_signature_mismatch(pytester: pytest.Pytester) -> None:
    module = """
        import dataclasses


        def truncate(text: str, *, limit: int) -> str:
            return text[:limit]


        async def fetch(url: str) -> str:
            return url


        class Meter:
            def __init__(self) -> None:
                self.total = 0

            def add(self) -> None:
                self.total += 1


        class Plain:
            pass


        @dataclasses.dataclass
        class Point:
            x: int


        def nothing() -> None:
            return None


        def misuse() -> str:
            return truncate("abc", 1)
    """
    tests = '''
        from lesson_kit import call_within


        def test_function(mod) -> None:
            """函数"""
            mod.truncate("abc", 2)


        async def test_coroutine(mod) -> None:
            """协程函数"""
            await mod.fetch("a", timeout=1)


        def test_constructor(mod) -> None:
            """构造函数"""
            mod.Meter(10)


        def test_method(mod) -> None:
            """方法"""
            meter = mod.Meter()
            call_within(lambda: meter.add(5), seconds=1)


        def test_plain_class(mod) -> None:
            """没写 __init__ 的类"""
            mod.Plain(limit=1)


        def test_dataclass(mod) -> None:
            """dataclass"""
            mod.Point(1, 2)


        def test_result(mod) -> None:
            """返回值结构不对"""
            len(mod.nothing())


        def test_own_call(mod) -> None:
            """学习者自己的代码里调用错了"""
            mod.misuse()
    '''
    run = judge(pytester, module, tests)

    def parts(name: str) -> list[str]:
        return run.cases[name].message.splitlines()

    function = parts("函数")
    assert function[0] == (
        "判题调用你写的函数 truncate 时参数对不上。"
        '判题这样调用：mod.truncate("abc", 2)（2 个位置参数）；'
        + "你的 truncate 现在接受 truncate(text: str, *, limit: int) -> str"
    )
    assert function[1].endswith(
        "solution/mod.py 第 5 行：def truncate(text: str, *, limit: int) -> str:"
    )
    assert function[2].startswith("期望：按要求里的签名定义 truncate 的参数")
    assert function[3] == (
        "实际：抛出了 TypeError: truncate() takes 1 positional argument but 2 were given"
    )
    coroutine = parts("协程函数")
    assert coroutine[0].startswith("判题调用你写的协程函数 fetch 时参数对不上。")
    assert "（1 个位置参数，关键字参数 timeout）" in coroutine[0]
    assert coroutine[0].endswith("你的 fetch 现在接受 fetch(url: str) -> str")
    constructor = parts("构造函数")
    assert constructor[0].startswith("判题调用你写的类 Meter 时参数对不上。")
    assert constructor[0].endswith("你的 Meter 现在接受 Meter()")
    assert constructor[1].endswith("第 14 行：def __init__(self) -> None:")
    method = parts("方法")
    assert method[0].startswith(
        "判题调用你写的方法 Meter.add 时参数对不上。判题这样调用：meter.add(5)"
    )
    assert method[0].endswith("你的 Meter.add 现在接受 Meter.add(self) -> None")
    plain = parts("没写 __init__ 的类")
    assert plain[0].endswith("你的 Plain 现在接受 Plain()")
    assert plain[1].endswith("第 21 行：class Plain:")
    assert parts("dataclass")[0].endswith("你的 Point 现在接受 Point(x: int)")
    # 返回值结构不对、学习者自己调用错了：维持原来的说明
    assert parts("返回值结构不对")[0].startswith("判题处理你的代码给出的结果时出错了：TypeError")
    own = parts("学习者自己的代码里调用错了")
    assert own[0].startswith("你的代码抛出了 TypeError")
    assert own[1].endswith('return truncate("abc", 1)')


DECORATORS = """
    import functools


    def narrow(func):
        @functools.wraps(func)
        def wrapper(*args):
            return func(*args)

        return wrapper


    def forgets_return(func):
        def wrapper(*args, **kwargs):
            return func(*args, **kwargs)


    def bare_wraps(func):
        @functools.wraps
        def wrapper(*args, **kwargs):
            return func(*args, **kwargs)

        return wrapper


    def makes_async(func):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            return func(*args, **kwargs)

        return wrapper
"""


def test_decorator_mistakes(pytester: pytest.Pytester) -> None:
    tests = '''
        from lesson_kit import assert_no_raise, call_within


        def build(a, b=0):
            return a + b


        def test_narrow(mod) -> None:
            """漏传关键字参数"""
            decorated = mod.narrow(build)
            decorated(1, b=2)


        def test_narrow_helper(mod) -> None:
            """漏传关键字参数，有自己的说明"""
            decorated = mod.narrow(build)
            assert_no_raise(lambda: decorated(1, b=2), note="参数没有传下去")


        def test_none(mod) -> None:
            """忘了 return wrapper"""
            decorated = mod.forgets_return(build)
            call_within(lambda: decorated(1), seconds=1)


        def test_bare_wraps(mod) -> None:
            """wraps 后面漏了 (func)"""
            mod.bare_wraps(build)(1)


        def test_bare_wraps_two(mod) -> None:
            """wraps 后面漏了 (func)，两个参数"""
            mod.bare_wraps(build)(1, 2)


        def test_bare_wraps_none(mod) -> None:
            """wraps 后面漏了 (func)，没有参数"""
            mod.bare_wraps(build)()


        def test_async(mod) -> None:
            """写成 async def"""
            call_within(lambda: mod.makes_async(build)(1), seconds=1)
    '''
    run = judge(pytester, DECORATORS, tests)
    for name in ("漏传关键字参数", "漏传关键字参数，有自己的说明"):
        lines = run.cases[name].message.splitlines()
        assert lines[0].startswith("被装饰的函数在调用时参数对不上：你的包装函数接不住")
        assert lines[0].endswith("你的包装函数现在是 wrapper(*args)")
        assert lines[1].endswith("solution/mod.py 第 7 行：def wrapper(*args):")
        assert lines[2].startswith("期望：包装函数写成 def wrapper(*args, **kwargs)")
        assert "build" not in lines[0].split("；")[-1]
    none = run.cases["忘了 return wrapper"].message.splitlines()
    assert none[0].startswith("判题要调用你的代码返回的函数 decorated，得到的却是 None")
    assert none[-1] == "实际：返回了 None"
    for name in ("", "，两个参数", "，没有参数"):
        assert "@wraps 后面漏了 (func)" in run.cases[f"wraps 后面漏了 (func){name}"].message
    made_async = run.cases["写成 async def"].message.splitlines()
    assert made_async[0].startswith("你的 wrapper 写成了 async def")
    assert made_async[1].endswith("solution/mod.py 第 28 行：async def wrapper(*args, **kwargs):")
    assert "call_within" not in run.cases["写成 async def"].message


def test_labelled_assertion_in_setup(pytester: pytest.Pytester) -> None:
    tests = '''
        import pytest


        @pytest.fixture
        def checked(mod) -> None:
            raise AssertionError("检查没有通过\\n期望：退出码 0\\n实际：退出码 2")


        def test_value(checked) -> None:
            """要求"""
    '''
    run = judge(pytester, GOOD, tests)
    # JUnit 报告在外面包了一层引号，它要单独成一行，不粘在「实际」后面
    assert run.cases["要求"].body.splitlines()[-1] == "实际：退出码 2"
    assert run.cases["要求"].message.splitlines()[-2:] == ["实际：退出码 2", '"']


@pytest.mark.skipif(sys.platform == "win32", reason="Windows 上不检查内存")
@pytest.mark.parametrize("has_ps", [True, False])
def test_memory_limit(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch, has_ps: bool
) -> None:
    monkeypatch.setenv("LESSON_MEMORY_LIMIT_MB", "400")
    if not has_ps:
        # 和沙盒里一样，运行 ps 时得到 OSError
        monkeypatch.setenv("PATH", str(pytester.mkdir("empty")))
    module = """
        def value() -> int:
            return 1


        def grow() -> None:
            kept = []
            while True:
                try:
                    kept.append(bytes(100_000))
                except Exception:
                    pass
    """
    tests = '''
        from lesson_kit import call_within


        def test_grow(mod) -> None:
            """停不下来的追加"""
            mod.grow()


        def test_grow_in_thread(mod) -> None:
            """在另一个线程里"""
            call_within(mod.grow, seconds=20)


        def test_after(mod) -> None:
            """后面的用例照常运行"""
            assert mod.value() == 1
    '''
    run = judge(pytester, module, tests)
    for name in ("停不下来的追加", "在另一个线程里"):
        lines = run.cases[name].message.splitlines()
        assert lines[0].startswith("用的内存太多，被判题打断")
        assert "solution/mod.py 第" in lines[1]
    assert run.cases["后面的用例照常运行"].passed
    if sys.platform == "darwin" and not has_ps:
        assert "内存保护：ps 用不了" in run.stdout


@pytest.mark.skipif(sys.platform == "win32", reason="Windows 上不检查内存")
def test_memory_without_import(monkeypatch: pytest.MonkeyPatch) -> None:
    """看守线程运行时不再导入模块：这时 resource 导入不了，照样查得到用量"""
    monkeypatch.setitem(sys.modules, "resource", None)
    assert _memory._peak() > 0


@pytest.mark.skipif(sys.platform in ("win32", "linux"), reason="只有 macOS 用 ps 查用量")
def test_memory_without_ps(monkeypatch: pytest.MonkeyPatch) -> None:
    """ps 运行不了时按峰值算，看守线程不能就此退出"""
    monkeypatch.setenv("PATH", "")
    monkeypatch.setattr(os, "defpath", "")
    monkeypatch.setattr(_memory._State, "degraded", None)
    assert _memory._current() >= _memory._peak() > 0
    assert "ps 用不了" in (_memory.degraded() or "")


def test_memory_unsupported(monkeypatch: pytest.MonkeyPatch) -> None:
    """查不到用量的系统上不启动看守线程，并写明没有启用"""
    monkeypatch.setattr(_memory._State, "degraded", None)
    monkeypatch.setattr(_memory, "_stopped", None)
    monkeypatch.setattr(sys, "platform", "win32")
    _memory.start_watching()
    assert _memory._stopped is None
    assert "没有启用" in (_memory.degraded() or "")


def test_memory_watcher_crash(monkeypatch: pytest.MonkeyPatch) -> None:
    """看守线程意外出错时留下说明，不悄悄退出"""

    def broken() -> int:
        raise RuntimeError("查不到")

    monkeypatch.setattr(_memory._State, "degraded", None)
    monkeypatch.setattr(_memory, "_peak", broken)
    _memory._watch(threading.Event())
    assert "没有内存保护：RuntimeError('查不到')" in (_memory.degraded() or "")


INTERRUPTING = """
import asyncio

async def one_by_one(call):
    return await call()

async def gathered(call):
    return await asyncio.gather(call(), return_exceptions=True)

def value() -> int:
    return 1
"""

INTERRUPT_TESTS = '''
import asyncio

import pytest


async def interrupt():
    raise KeyboardInterrupt


def test_before(mod) -> None:
    """排在前面"""
    assert mod.value() == 1


def test_gathered(mod) -> None:
    """放进另外的任务"""
    asyncio.run(mod.gathered(interrupt))


async def test_plugin_loop(mod) -> None:
    """用插件的事件循环"""
    await mod.gathered(interrupt)


def test_sync(mod) -> None:
    """同步的用例"""
    raise KeyboardInterrupt


async def test_after(mod) -> None:
    """排在后面"""
    assert mod.value() == 1
'''


def test_interrupt_fails_only_that_case(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("MLL_JUDGE_ENVIRONMENT", str(pytester.path / "environment"))
    run = judge(pytester, INTERRUPTING, INTERRUPT_TESTS)
    passed = {name: case.passed for name, case in run.cases.items()}
    assert passed == {
        "排在前面": True,
        "放进另外的任务": False,
        "用插件的事件循环": False,
        "同步的用例": False,
        "排在后面": True,
    }
    for name in ("放进另外的任务", "用插件的事件循环"):
        assert "asyncio.gather" in run.cases[name].message
        assert run.cases[name].message.endswith("实际：用例被 KeyboardInterrupt 中断")
    assert run.cases["同步的用例"].message.startswith("KeyboardInterrupt（按 Ctrl+C 时的异常）没有")


def test_not_run_cases_are_reported(
    pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("MLL_JUDGE_ENVIRONMENT", raising=False)
    run = judge(pytester, INTERRUPTING, INTERRUPT_TESTS)
    assert list(run.cases) == [
        "排在前面",
        "放进另外的任务",
        "用插件的事件循环",
        "同步的用例",
        "排在后面",
    ]
    report = ET.parse(pytester.path / "report.xml").getroot()
    skipped = [item.get("message") for item in report.iter("skipped")]
    assert skipped == ["没有跑到：测试进程被中断了"] * 4


def test_error_swallowed_by_logging(pytester: pytest.Pytester) -> None:
    module = """
        import logging

        class JsonFormatter(logging.Formatter):
            def format(self, record):
                return json.dumps({"text": record.getMessage()})

        def bad_arguments(logger):
            logger.warning("%d 次", "三")
    """
    tests = '''
        import io
        import logging

        import pytest
        from lesson_kit import assert_equal, run_python, target_dir

        def write(formatter=None):
            stream = io.StringIO()
            handler = logging.StreamHandler(stream)
            handler.setFormatter(formatter)
            logger = logging.Logger("judge")
            logger.addHandler(handler)
            return logger, stream

        def test_labelled(mod) -> None:
            """三段式的断言"""
            logger, stream = write(mod.JsonFormatter())
            logger.warning("一")
            logger.warning("二")
            assert_equal("应当有一条日志", expected=1, actual=len(stream.getvalue().splitlines()))

        def test_plain(mod) -> None:
            """普通的断言"""
            logger, stream = write(mod.JsonFormatter())
            logger.warning("一")
            assert stream.getvalue() != ""

        def test_arguments(mod) -> None:
            """占位符和参数对不上"""
            logger, stream = write()
            mod.bad_arguments(logger)
            assert_equal("应当有一条日志", expected=1, actual=len(stream.getvalue().splitlines()))

        def test_child(mod) -> None:
            """子进程里的日志"""
            code = "import logging, mod; h = logging.StreamHandler(); "
            code += "h.setFormatter(mod.JsonFormatter()); logging.basicConfig(handlers=[h]); "
            code += "logging.warning('一')"
            result = run_python(["-c", code], cwd=target_dir(), timeout=10)
            assert_equal("标准错误里应当是 JSON", expected="{", actual=result.stderr[:1])

        def test_unrelated(mod) -> None:
            """和日志无关"""
            assert_equal("不带上一条用例的日志错误", expected=1, actual=2)
    '''
    run = judge(pytester, module, tests)
    labelled = run.cases["三段式的断言"].message.split("\n")
    assert labelled[0] == "应当有一条日志"
    assert "NameError: name 'json' is not defined" in labelled[1]
    assert labelled[2].startswith("位置：") and "solution/mod.py 第 6 行：" in labelled[2]
    assert labelled[3:] == ["期望：1", "实际：0"]
    plain = run.cases["普通的断言"].message
    assert plain.startswith("写日志时出错") and "NameError" in plain.split("\n")[-1]
    arguments = run.cases["占位符和参数对不上"].message
    assert "TypeError" in arguments and "第 9 行" in arguments
    child = run.cases["子进程里的日志"].message
    assert "NameError" in child and "solution/mod.py 第 6 行" in child
    assert "日志" not in run.cases["和日志无关"].message.split("\n", 1)[1]


WAITING = '''
import asyncio
import subprocess
import sys
import time
from types import ModuleType

import pytest
from lesson_kit import waiting_for


async def test_wait_for(mod: ModuleType) -> None:
    """判题自己等结果"""
    await asyncio.wait_for(asyncio.sleep(10), timeout=0.2)


async def test_waiting_for(mod: ModuleType) -> None:
    """写明了在等什么"""
    with waiting_for("响应头：先返回流式响应，再逐片读模型"):
        await asyncio.wait_for(asyncio.sleep(10), timeout=0.2)


def test_process(mod: ModuleType) -> None:
    """等子进程"""
    subprocess.run([sys.executable, "-c", "import time; time.sleep(10)"], timeout=0.3)


async def test_learner(mod: ModuleType) -> None:
    """练习自己抛出的超时"""
    await mod.give_up()


def test_other_error(mod: ModuleType) -> None:
    """别的异常不受影响"""
    with waiting_for("结果"):
        raise ValueError("别的错")


@pytest.mark.skipif(True, reason="这个系统上不检查：Windows 没有 SIGTERM")
def test_signal(mod: ModuleType) -> None:
    """收到 SIGTERM 后退出"""
'''

GIVES_UP = """
import asyncio


async def give_up() -> None:
    async with asyncio.timeout(0.05):
        await asyncio.sleep(10)
"""


def test_waiting_timeout(pytester: pytest.Pytester) -> None:
    cases = judge(pytester, GIVES_UP, WAITING).cases
    assert cases["判题自己等结果"].message.splitlines() == [
        "判题等了 0.2 秒没有等到你的代码给出结果："
        "你的代码可能卡住了，或者要等全部做完才给出第一个结果",
        "期望：在限时内等到",
        "实际：一直没有等到（TimeoutError）",
    ]
    assert cases["写明了在等什么"].message.splitlines()[0] == (
        "判题等了 0.2 秒没有等到响应头：先返回流式响应，再逐片读模型"
    )
    assert cases["等子进程"].message.startswith("判题等了 0.3 秒没有等到")
    # 超时是练习自己抛出来的，说明仍指到练习里的那一行
    assert "判题等了" not in cases["练习自己抛出的超时"].message
    assert "mod.py" in cases["练习自己抛出的超时"].message
    assert "别的错" in cases["别的异常不受影响"].message


def test_progress_survives_kill(pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch) -> None:
    """测试进程被强制结束时，已经有的结果和正在跑的那一条都留在记录里"""
    record = pytester.path / "progress.jsonl"
    monkeypatch.setenv("MLL_JUDGE_PROGRESS", str(record))
    tests = '''
import os
from types import ModuleType

from lesson_kit import assert_equal


def test_first(mod: ModuleType) -> None:
    """要求一"""
    assert "MLL_JUDGE_PROGRESS" not in os.environ


def test_second(mod: ModuleType) -> None:
    """要求二"""
    assert_equal("算错了", expected=2, actual=mod.value())


def test_third(mod: ModuleType) -> None:
    """要求三"""
    os._exit(9)


def test_fourth(mod: ModuleType) -> None:
    """要求四"""
'''
    pytester.makefile(".toml", pyproject=PYPROJECT)
    (pytester.path / "solution").mkdir()
    (pytester.path / "solution" / "mod.py").write_text(GOOD, encoding="utf-8")
    (pytester.path / "tests").mkdir()
    (pytester.path / "tests" / "conftest.py").write_text(CONFTEST, encoding="utf-8")
    (pytester.path / "tests" / "test_mod.py").write_text(tests, encoding="utf-8")
    pytester.runpytest_subprocess("-c", "pyproject.toml", "tests", "-p", "no:cacheprovider")
    events = [json.loads(line) for line in record.read_text(encoding="utf-8").splitlines()]
    assert [event["names"] for event in events if event["type"] == "list"] == [
        ["要求一", "要求二", "要求三", "要求四"]
    ]
    assert [(event["name"], event["state"]) for event in events if event["type"] == "case"] == [
        ("要求一", "passed"),
        ("要求二", "failed"),
    ]
    assert events[-1]["type"] == "start" and events[-1]["name"] == "要求三"


def test_indentation_error(pytester: pytest.Pytester) -> None:
    message = judge(pytester, "def value() -> int:\nreturn 1\n").cases["value 返回 1"].message
    assert "有缩进错误，Python 没法读懂这个文件" in message


def test_only_judge_can_skip(pytester: pytest.Pytester) -> None:
    """判题声明的跳过带着原因；练习代码自己跳过的算没满足，写成同样的原因也不行。"""
    module = """
        import unittest

        import pytest

        def by_pytest():
            pytest.skip("这个系统上不检查：随便写的")

        def by_unittest():
            raise unittest.SkipTest("这个系统上不检查：随便写的")
    """
    tests = """
        import pytest

        @pytest.mark.skipif(True, reason="这个系统上不检查：Windows 没有 SIGTERM")
        def test_declared():
            '''判题声明的'''

        def test_pytest(mod):
            '''练习代码用 pytest.skip'''
            mod.by_pytest()

        def test_unittest(mod):
            '''练习代码用 SkipTest'''
            mod.by_unittest()
    """
    run = judge(pytester, module, tests)
    [skipped] = ET.parse(pytester.path / "report.xml").getroot().iter("skipped")
    assert skipped.get("message") == "这个系统上不检查：Windows 没有 SIGTERM"
    for name, thrown in (
        ("练习代码用 pytest.skip", "Skipped"),
        ("练习代码用 SkipTest", "SkipTest"),
    ):
        case = run.cases[name]
        assert not case.passed
        assert case.message.startswith("你的代码让判题跳过了这条要求")
        assert f"抛出了 {thrown}" in case.message

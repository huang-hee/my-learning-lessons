"""在子进程里跑一节迷你课的判题，检查 JUnit 报告里的要求和失败说明。"""

import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from textwrap import dedent

import pytest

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

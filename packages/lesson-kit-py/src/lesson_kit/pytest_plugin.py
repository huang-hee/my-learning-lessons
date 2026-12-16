"""判题用的 pytest 插件，装了本包就自动加载（入口点 pytest11）。

- 把测试函数 docstring 的第一行记成「要求」：
  pytest 的用例名必须是合法的函数名，写不下带标点的中文要求。
- 用例里抛出的不是断言失败的异常（被测代码出错、本包的三段式说明），失败说明换成三段式中文，
  附学习者代码里出错的那一行；
  原始调用栈放进「lesson-kit：原始调用栈」一节，只在 pytest 自己的输出里。
- 判题结束、被 Ctrl+C、收到 SIGTERM / SIGHUP 时，结束本包启动的子进程和服务。
- 判题结束时被测代码起的线程、进程还没结束：说明原因后直接结束测试进程，不卡在退出阶段。
"""

import multiprocessing
import os
import signal
import sys
import threading
import time
import traceback
from collections.abc import Generator
from pathlib import Path
from types import FrameType

import pytest

from lesson_kit import _cleanup, _target
from lesson_kit._describe import describe, learner_location, raised_in
from lesson_kit._errors import JudgeFailure, LessonKitError, explain
from lesson_kit._watchdog import Expired, TasksStuck, interrupt_while

REQUIREMENT_PROPERTY = "requirement"
RAW_SECTION = "lesson-kit：原始调用栈"
# 一段捕获的输出最多保留这么多字符（最后的部分）：被测代码打印大量输出时，判题输出不被淹没
SECTION_LIMIT = 20_000
# 判题结束后等被测代码的线程、进程自己结束的时间
LINGER_GRACE = 1.0
# 用例结束、pytest-asyncio 关闭事件循环时，取消后还不结束的任务最多等这么久
TASKS_STUCK_LIMIT = 3.0

_lesson_dirs: list[Path] = []
_previous_handlers: dict[int, object] = {}
_exit_status = 0

_PYTEST_OUTCOMES = (
    pytest.fail.Exception,
    pytest.skip.Exception,
    pytest.xfail.Exception,
    pytest.exit.Exception,
)


def pytest_configure(config: pytest.Config) -> None:
    directory = config.inipath.parent if config.inipath is not None else config.rootpath
    _lesson_dirs.append(directory.resolve())
    _target.set_lesson_dir(_lesson_dirs[-1])
    if len(_lesson_dirs) == 1:
        _install_termination_handlers()


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    for item in items:
        function = getattr(item, "function", None)
        doc = (getattr(function, "__doc__", None) or "").strip()
        if doc:
            item.user_properties.append((REQUIREMENT_PROPERTY, doc.splitlines()[0]))


def _explanation(error: BaseException) -> str | None:
    """要换成三段式说明的异常返回说明文字；断言失败、pytest 自己的结果（超时、跳过）返回 None。"""
    if isinstance(error, JudgeFailure | LessonKitError):
        return str(error)
    if isinstance(error, _PYTEST_OUTCOMES) or isinstance(error, KeyboardInterrupt):
        return None
    target = _target.target_dir_or_none()
    if isinstance(error, TasksStuck):
        return explain(
            f"用例结束后关闭事件循环时，被测代码创建的任务取消后 {TASKS_STUCK_LIMIT:g} 秒还没结束："
            "可能接住了 CancelledError 没有再抛出，或者在 finally 里一直在等",
            expected="取消后任务很快结束",
            actual="一直没有结束",
        )
    if isinstance(error, Expired):
        location = learner_location(error, target)
        where = f"\n位置：{location}" if location else ""
        return explain(
            "被测代码到了限时还没结束，被判题打断：可能有死循环，或者卡住了事件循环" + where,
            expected="在限时内结束",
            actual="一直没有结束",
        )
    if isinstance(error, AssertionError) and not raised_in(error, target):
        return None
    return describe(error, target)


def _shorten(content: str) -> str:
    if len(content) <= SECTION_LIMIT:
        return content
    return f"（前面 {len(content) - SECTION_LIMIT} 个字符已省略）\n{content[-SECTION_LIMIT:]}"


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(
    item: pytest.Item, call: pytest.CallInfo[None]
) -> Generator[None, pytest.TestReport, pytest.TestReport]:
    report = yield
    report.sections = [(title, _shorten(content)) for title, content in report.sections]
    if call.excinfo is None or not report.failed:
        return report
    error = call.excinfo.value
    text = _explanation(error)
    if text is None:
        return report
    report.sections.append((RAW_SECTION, _shorten("".join(traceback.format_exception(error)))))
    # 准备阶段出错时，JUnit 报告把说明包在 failed on setup with "…" 里：末尾换行让引号单独成一行，
    # 不粘在「实际」后面
    report.longrepr = text if report.when == "call" else f"{text}\n"
    return report


def _closing_loop(thread_id: int) -> bool:
    """这个线程正卡在 asyncio 关闭事件循环、等所有任务取消完的那一步。"""
    frame = sys._current_frames().get(thread_id)
    while frame is not None:
        code = frame.f_code
        if code.co_name == "_cancel_all_tasks" and code.co_filename.replace("\\", "/").endswith(
            "asyncio/runners.py"
        ):
            return True
        frame = frame.f_back
    return False


@pytest.hookimpl(wrapper=True)
def pytest_runtest_teardown(item: pytest.Item, nextitem: pytest.Item | None) -> Generator[None]:
    """pytest-asyncio 关闭事件循环时要等所有任务结束：被测代码的任务吞掉取消会让判题一直卡住。"""
    thread_id = threading.get_ident()
    with interrupt_while(lambda: _closing_loop(thread_id), TASKS_STUCK_LIMIT, TasksStuck):
        yield


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    global _exit_status
    _exit_status = int(exitstatus)
    _cleanup.stop_all()


@pytest.hookimpl(trylast=True)
def pytest_unconfigure(config: pytest.Config) -> None:
    if _lesson_dirs:
        _lesson_dirs.pop()
    _target.set_lesson_dir(_lesson_dirs[-1] if _lesson_dirs else None)
    if _lesson_dirs:
        # pytester 在进程里跑的内层判题：外层还没结束
        return
    _cleanup.stop_all()
    _restore_termination_handlers()
    _exit_if_stuck()


def _on_terminate(signum: int, frame: FrameType | None) -> None:
    # 课程命令超时或被 Ctrl+C 时会结束整个测试进程组，但本包的子进程各自成组，收不到：先把它们结束
    _cleanup.stop_all(quick=True)
    signal.signal(signum, signal.SIG_DFL)
    os.kill(os.getpid(), signum)


def _install_termination_handlers() -> None:
    if sys.platform == "win32" or threading.current_thread() is not threading.main_thread():
        return
    for signum in (signal.SIGTERM, signal.SIGHUP):
        if signal.getsignal(signum) == signal.SIG_DFL:
            _previous_handlers[signum] = signal.signal(signum, _on_terminate)


def _restore_termination_handlers() -> None:
    for signum in list(_previous_handlers):
        if signal.getsignal(signum) == _on_terminate:
            signal.signal(signum, signal.SIG_DFL)
        del _previous_handlers[signum]


def _exit_if_stuck() -> None:
    """被测代码起的线程不退出，解释器退出时会一直等它：说明原因后直接结束进程。

    被测代码用 multiprocessing 起的子进程没结束时先结束它们（解释器退出时也会等它们）。
    """
    deadline = time.monotonic() + LINGER_GRACE
    main = threading.main_thread()

    def lingering() -> list[threading.Thread]:
        return [t for t in threading.enumerate() if t is not main and t.is_alive() and not t.daemon]

    for thread in lingering():
        thread.join(max(0.0, deadline - time.monotonic()))
    children = multiprocessing.active_children() if "multiprocessing" in sys.modules else []
    for child in children:
        child.join(max(0.0, deadline - time.monotonic()))
    leftover_children = [child for child in children if child.is_alive()]
    for child in leftover_children:
        child.kill()
        child.join(1.0)
    stuck = lingering()
    if not stuck and not leftover_children:
        return
    parts = []
    if stuck:
        names = "、".join(thread.name for thread in stuck[:5])
        parts.append(f"{len(stuck)} 个线程还没结束（{names}）")
    if leftover_children:
        parts.append(f"{len(leftover_children)} 个子进程还没结束，已经结束了它们")
    sys.stderr.write(
        f"\n判题结束时，被测代码起的{'；'.join(parts)}。"
        "代码里启动的线程、进程要在用完后停掉（或者把线程设成 daemon），"
        "否则程序退出时会一直等它们。\n"
    )
    if stuck:
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(_exit_status)

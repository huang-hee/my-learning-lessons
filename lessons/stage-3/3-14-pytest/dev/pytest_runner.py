"""把学习者的测试放到多份实现上各跑一遍，记录每一份的收集结果和各阶段的状态。

每一份都在自己的进程里跑，导入、应用和全局状态互不相干。启动进程、导入 pytest 和 FastAPI
占了一次运行的九成时间，所以先在这里导入好，再用 fork 复制出子进程；没有 fork 的系统
（Windows）逐份启动新进程。同时最多跑 workers 份。
"""

import contextlib
import gc
import io
import json
import os
import random
import re
import subprocess
import sys
import time
import traceback
import warnings
from json import dumps
from pathlib import Path
from typing import NotRequired, TypedDict

import fastapi  # noqa: F401  先导入，各份测试共用
import httpx  # noqa: F401
import pytest

with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    import fastapi.testclient  # noqa: F401


# 测试跑完了，结果却写不出来时的退出码
RECORD_FAILED = 70
PYTEST_ARGS = [
    "-p",
    "anyio.pytest_plugin",
    "-p",
    "pytest_asyncio.plugin",
    "-p",
    "pytest_cov.plugin",
    "-p",
    "pytest_timeout",
    "-p",
    "no:cacheprovider",
    "-q",
]


class Job(TypedDict):
    root: str
    order: str
    timeout: float
    # 有一条测试在执行时失败就停：判题只要知道错误有没有被发现
    stop_at_failure: bool
    report: str


class Plan(TypedDict):
    jobs: list[Job]
    workers: int
    limit: float
    # 第一份是正确的实现，它没通过时后面的结果都没有意义
    first_must_pass: bool
    fork: bool


class Report(TypedDict):
    code: int
    cases: list[str]
    collection_errors: list[tuple[str, str]]
    reports: list[tuple[str, str, str, str]]
    output: str
    seconds: float
    durations: dict[str, float]
    # 没有跑完时才有：exited 进程自己退出，stopped 到时间被结束，unrecorded 结果写不出来
    ended: NotRequired[str]
    current: NotRequired[str]


def report_detail(report: pytest.TestReport | pytest.CollectReport) -> str:
    detail = report.longrepr
    if isinstance(detail, tuple):
        message = str(detail[-1]).removeprefix("Skipped: ")
    elif isinstance(detail, str):
        message = detail.removeprefix("[XPASS(strict)] ")
    elif (crash := getattr(detail, "reprcrash", None)) is not None:
        message = str(crash.message)
        if (
            "PytestUnraisableExceptionWarning" in message
            and "was never awaited" in report.longreprtext
        ):
            message = "创建了协程但没有 await"
        elif limit := re.search(r"Timeout \(>([\d.]+)s\) from pytest-timeout", message):
            message = f"超过 {float(limit[1]):g} 秒还没有结束，已中断"
    else:
        message = report.longreprtext.rpartition("\n")[-1].removeprefix("E   ")
    first_line = message.partition("\n")[0].strip()
    return first_line if len(first_line) <= 180 else first_line[:177] + "…"


def start_of(order: str, count: int) -> int:
    """「1/4」表示从四分之一处的那条测试开始，跑完后面的再跑前面的。返回它的位置。"""
    part, _, whole = order.partition("/")
    return (count - 1) * int(part) // int(whole)


class Results:
    def __init__(self, order: str, stop_at_failure: bool, progress: Path) -> None:
        self.order = order
        self.stop_at_failure = stop_at_failure
        self.progress = progress
        self.session: pytest.Session | None = None
        self.durations: dict[str, float] = {}
        self.collected: list[str] = []
        self.collection_errors: list[tuple[str, str]] = []
        self.reports: list[tuple[str, str, str, str]] = []
        self.subtest_details: dict[str, str] = {}

    def pytest_sessionstart(self, session: pytest.Session) -> None:
        self.session = session

    def pytest_runtest_logstart(self, nodeid: str) -> None:
        # 进程中途没了时，靠它说出停在哪一条
        self.progress.write_text(nodeid, encoding="utf-8")

    @pytest.hookimpl(trylast=True)
    def pytest_collection_modifyitems(self, items: list[pytest.Item]) -> None:
        original = list(items)
        if self.order == "reverse":
            items.reverse()
        elif self.order == "shuffle":
            random.Random(314).shuffle(items)
            if len(items) > 1 and items == original:
                items.append(items.pop(0))
        elif items and self.order != "normal":
            first = start_of(self.order, len(items))
            items[:] = items[first:] + items[:first]
        self.collected = [item.nodeid for item in items]

    def pytest_collectreport(self, report: pytest.CollectReport) -> None:
        if report.failed:
            self.collection_errors.append((report.nodeid or "specs/", report_detail(report)))

    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        outcome: str = report.outcome
        detail = ""
        if hasattr(report, "wasxfail"):
            outcome = "xfailed" if report.skipped else "xpassed"
            detail = str(report.wasxfail).partition("\n")[0]
        elif isinstance(report.longrepr, str) and report.longrepr.startswith("[XPASS(strict)] "):
            outcome = "xpassed"
        if outcome != "passed" and not detail:
            detail = report_detail(report)
        if isinstance(report, pytest.SubtestReport) and outcome in ("passed", "failed"):
            if outcome == "failed":
                self.subtest_details.setdefault(report.nodeid, detail)
            return
        # 有子测试失败，所属的测试就算失败；unittest 的 subTest 不会改所属测试的结果
        if report.when == "call" and report.nodeid in self.subtest_details:
            outcome, detail = "failed", self.subtest_details[report.nodeid]
        self.reports.append((report.nodeid, report.when, outcome, detail))
        spent = self.durations.get(report.nodeid, 0.0)
        self.durations[report.nodeid] = round(spent + report.duration, 3)
        if self.stop_at_failure and self.session is not None:
            if report.when == "call" and outcome == "failed":
                self.session.shouldfail = "已经发现错误"


def progress_file(job: Job) -> Path:
    return Path(job["report"]).with_suffix(".current")


def log_file(job: Job) -> Path:
    return Path(job["report"]).with_suffix(".log")


def save(job: Job, report: Report) -> None:
    """先写到旁边再改名，读到的报告总是完整的。"""
    path = Path(job["report"])
    draft = path.with_suffix(".draft")
    draft.write_text(dumps(report), encoding="utf-8")
    os.replace(draft, path)


def run_job(job: Job) -> int:
    """在当前进程里跑一份，返回进程的退出码。"""
    root = Path(job["root"]).resolve()
    results = Results(job["order"], job["stop_at_failure"], progress_file(job))
    output = io.StringIO()
    os.chdir(root)
    started = time.monotonic()
    with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
        code = pytest.main(
            [
                *PYTEST_ARGS,
                "-c",
                "pytest.ini",
                "--timeout",
                str(job["timeout"]),
                "--basetemp",
                ".pytest-tmp",
                "--tb=short",
                "specs",
            ],
            plugins=[results],
        )
    try:
        lines = output.getvalue().strip().splitlines()[-10:]
        save(
            job,
            {
                "code": int(code),
                "cases": results.collected,
                "collection_errors": results.collection_errors,
                "reports": results.reports,
                "output": "\n".join(lines).replace(str(root), ".").replace(job["root"], "."),
                "seconds": round(time.monotonic() - started, 3),
                "durations": results.durations,
            },
        )
    except Exception:
        traceback.print_exc()
        return RECORD_FAILED
    return 0


class Child:
    """正在跑一份测试的子进程。"""

    def __init__(self, job: Job, *, fork: bool) -> None:
        self.job = job
        self.started = time.monotonic()
        self.pid = 0
        self.process: subprocess.Popen[bytes] | None = None
        if fork and sys.platform != "win32":
            self.pid = os.fork()
            if self.pid == 0:
                run_and_exit(job)
        else:
            task = Path(job["report"]).with_suffix(".task")
            task.write_text(json.dumps(job), encoding="utf-8")
            self.process = subprocess.Popen([sys.executable, __file__, "--one", str(task)])

    def poll(self) -> int | None:
        if self.process is not None:
            return self.process.poll()
        if sys.platform == "win32":
            raise RuntimeError("Windows 上没有 fork")
        pid, status = os.waitpid(self.pid, os.WNOHANG)
        return None if pid == 0 else os.waitstatus_to_exitcode(status)

    def stop(self) -> None:
        if self.process is not None:
            self.process.kill()
            self.process.wait()
        elif sys.platform != "win32":
            import signal

            os.kill(self.pid, signal.SIGKILL)
            os.waitpid(self.pid, 0)


def run_and_exit(job: Job) -> None:
    """跑完就退出进程，不等测试留下的线程，也不执行从父进程带过来的收尾函数。"""
    code = 1
    try:
        log = os.open(log_file(job), os.O_WRONLY | os.O_CREAT | os.O_TRUNC)
        os.dup2(log, 1)
        os.dup2(log, 2)
        code = run_job(job)
    except BaseException:
        traceback.print_exc()
    finally:
        with contextlib.suppress(Exception):
            sys.stdout.flush()
            sys.stderr.flush()
        os._exit(code)


def finish(child: Child, code: int, ended: str) -> None:
    """进程没有留下报告时补一份，写明停在哪一条、怎么停的。"""
    job = child.job
    if Path(job["report"]).is_file():
        return
    current, log = progress_file(job), log_file(job)
    text = log.read_text(encoding="utf-8", errors="replace") if log.is_file() else ""
    save(
        job,
        {
            "code": code,
            "cases": [],
            "collection_errors": [],
            "reports": [],
            "output": "\n".join(text.strip().splitlines()[-10:]).replace(job["root"], "."),
            "seconds": round(time.monotonic() - child.started, 3),
            "durations": {},
            "ended": "unrecorded" if code == RECORD_FAILED else ended,
            "current": current.read_text(encoding="utf-8") if current.is_file() else "",
        },
    )


def run_all(jobs: list[Job], workers: int, deadline: float, longest: float, fork: bool) -> None:
    """同时最多跑 workers 份。到了 deadline 就结束还在跑的，没开始的不再开始。"""
    waiting = list(jobs)
    running: list[Child] = []
    while waiting or running:
        now = time.monotonic()
        if now >= deadline:
            waiting.clear()
        while waiting and len(running) < workers:
            running.append(Child(waiting.pop(0), fork=fork))
        for child in list(running):
            code = child.poll()
            if code is not None:
                finish(child, code, "exited")
            elif now >= deadline:
                # 总时间用完了，不是这一份的问题，不给它留报告
                child.stop()
            elif now - child.started > longest:
                child.stop()
                finish(child, 1, "stopped")
            else:
                continue
            running.remove(child)
        time.sleep(0.005)


def warm_up(folder: Path) -> None:
    """空跑一次 pytest，把它和插件用到时才导入的模块也导入好，子进程不用各导入一遍。"""
    folder.mkdir()
    (folder / "pytest.ini").write_text("[pytest]\n", encoding="utf-8")
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        pytest.main([*PYTEST_ARGS, "-c", str(folder / "pytest.ini"), str(folder)])


def main() -> None:
    plan: Plan = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    deadline = time.monotonic() + plan["limit"]
    jobs, fork, longest = plan["jobs"], plan["fork"], plan["limit"]
    if fork:
        warm_up(Path(sys.argv[1]).parent / "empty")
    # 已导入的依赖不参加垃圾回收，子进程不用反复扫它们，也不用为此复制内存
    gc.freeze()
    if plan["first_must_pass"]:
        first, *jobs = jobs
        # 比总时限早一点结束，这一份总有报告
        run_all([first], 1, deadline, plan["limit"] - 1, fork)
        path = Path(first["report"])
        report: Report = json.loads(path.read_text(encoding="utf-8"))
        if report["code"] != 0 or "ended" in report:
            return
        # 几份同时跑会慢一些，本来就慢的测试按它自己的用时放宽
        slowest = max(report["durations"].values(), default=0.0)
        for job in jobs:
            job["timeout"] = max(job["timeout"], 2 * slowest)
        longest = 15 + 3 * report["seconds"]
    run_all(jobs, plan["workers"], deadline, longest, fork)


if __name__ == "__main__":
    if sys.argv[1] == "--one":
        run_and_exit(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
    main()

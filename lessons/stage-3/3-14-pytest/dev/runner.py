from __future__ import annotations

import json
import os
import time
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from pathlib import Path
from shutil import copy2, copytree, ignore_patterns
from tempfile import TemporaryDirectory, mkdtemp
from typing import Literal, NotRequired, TypedDict, cast
from uuid import uuid4

from lesson_kit import PythonResult, explain, run_python

from dev.mutants import ALL_MUTATIONS, Base, Mutation

LESSON = Path(__file__).resolve().parents[1]
STARTER = LESSON / "starter"
REWRITTEN = LESSON / "dev" / "rewritten"
type Order = Literal["normal", "reverse", "shuffle", "1/4", "2/4", "3/4"]
IGNORED = ignore_patterns("__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", "*.pyc")
FAILURE_PHASE = {"setup": "夹具准备失败", "call": "测试失败", "teardown": "夹具清理失败"}
# 全部实现合计最多跑这么久，课文「动手写」写着同样的数；lesson.json 的限时要比它长
TIME_LIMIT = 90
# 同时跑几份。读者的测试在等待时，几份可以一起等
WORKERS = 4
SPECIAL_OUTCOME = {
    "skipped": "跳过",
    "xfailed": "预期失败（XFAIL）",
    "xpassed": "意外通过（XPASS）",
}


class Report(TypedDict):
    code: int
    cases: list[str]
    collection_errors: list[tuple[str, str]]
    reports: list[tuple[str, str, str, str]]
    output: str
    seconds: float
    durations: dict[str, float]
    ended: NotRequired[str]
    current: NotRequired[str]


@dataclass(frozen=True, slots=True)
class Run:
    cases: list[str]
    collection_errors: list[tuple[str, str]]
    reports: list[tuple[str, str, str, str]]
    code: int
    output: str
    seconds: float = 0
    durations: dict[str, float] = field(default_factory=dict)
    # 没有跑完时的原因和停在哪一条，见 dev/pytest_runner.py
    ended: str = ""
    current: str = ""

    @property
    def failures(self) -> list[str]:
        return [
            name
            for name, phase, outcome, _ in self.reports
            if phase == "call" and outcome == "failed"
        ]

    @property
    def completed(self) -> bool:
        if not self.cases or self.collection_errors:
            return False
        phases = Counter((name, phase) for name, phase, _, _ in self.reports)
        expected = Counter(
            (name, phase) for name in self.cases for phase in ("setup", "call", "teardown")
        )
        return phases == expected and all(
            outcome == "passed" or (phase == "call" and outcome == "failed")
            for _, phase, outcome, _ in self.reports
        )

    @property
    def passed(self) -> bool:
        return self.code == 0 and self.completed and not self.failures

    def detects_error(self, baseline: Run) -> bool:
        """有一条测试在执行时失败就算发现了。判题跑到第一处失败为止，后面的测试没有记录。"""
        return (
            self.code == 1
            and not self.collection_errors
            and bool(self.failures)
            and self.same_cases(baseline)
        )

    def same_cases(self, other: Run) -> bool:
        return Counter(self.cases) == Counter(other.cases)

    def changed_cases(self, baseline: Run) -> str:
        """收集到的测试和第一次不同时，写出多了哪些、少了哪些；相同或者没收集完时返回空字符串。"""
        if not self.cases or self.collection_errors or self.same_cases(baseline):
            return ""
        now, before = Counter(self.cases), Counter(baseline.cases)
        parts = [
            f"{label}{'、'.join(names[:2])}{f' 等 {len(names)} 条' if len(names) > 2 else ''}"
            for label, names in (
                ("多了 ", list((now - before).elements())),
                ("少了 ", list((before - now).elements())),
            )
            if names
        ]
        return "，".join(parts)

    def describe(self) -> str:
        if self.ended:
            return self.describe_end()
        if not self.cases and self.code == 5:
            return "specs/ 中没有发现可运行的测试"
        if self.passed:
            return f"{len(self.cases)} 个测试通过"
        issues = [
            describe_issue("收集失败", name, detail) for name, detail in self.collection_errors
        ]
        for name, phase, outcome, detail in self.reports:
            if outcome != "passed":
                label = FAILURE_PHASE[phase] if outcome == "failed" else SPECIAL_OUTCOME[outcome]
                issues.append(describe_issue(label, name, detail))
        if issues:
            summary = "；".join(issues[:3])
            if len(issues) > 3:
                summary += f"；另有 {len(issues) - 3} 处"
        else:
            summary = f"有测试未完整运行（pytest 退出码 {self.code}）"
        return f"{summary}\n{self.output}"

    def describe_end(self) -> str:
        where = f"运行到 {self.current} 时" if self.current else "收集测试时"
        if self.ended == "unrecorded":
            reason = (
                "测试跑完了，结果却写不出来，多半是有测试换掉了标准库的函数、用完没有还原。"
                "替换一律用 monkeypatch，它会自动还原"
            )
        elif self.ended == "stopped":
            reason = f"{where}一直没有结束，跑了 {self.seconds:.0f} 秒后整份中断"
        else:
            reason = (
                f"{where}，测试进程直接退出了（退出码 {self.code}），"
                "后面的测试都没有跑。检查有没有调用 os._exit"
            )
        return f"{reason}\n{self.output}".rstrip()


def describe_issue(label: str, name: str, detail: str) -> str:
    summary = f"{label}：{name}"
    return f"{summary}（{detail}）" if detail else summary


@dataclass(frozen=True, slots=True)
class Job:
    """把学习者的测试放到哪一份实现上、按什么顺序跑。again 表示在同一个目录里跑第二次。"""

    base: Base = "shipped"
    mutation: Mutation | None = None
    order: Order = "normal"
    again: bool = False


CORRECT = Job()
AGAIN = Job(again=True)
REWRITTEN_CORRECT = Job("rewritten")


def prepare(root: Path, target: Path, job: Job) -> None:
    copytree(STARTER / "session_app", root / "session_app", ignore=IGNORED)
    if job.base == "rewritten":
        copytree(
            REWRITTEN / "session_app", root / "session_app", ignore=IGNORED, dirs_exist_ok=True
        )
    copy2(STARTER / "pytest.ini", root / "pytest.ini")
    specs = target / "specs"
    if specs.is_dir():
        copytree(specs, root / "specs", ignore=IGNORED)
    else:
        (root / "specs").mkdir()
    if job.mutation is not None:
        job.mutation.apply(root / "session_app", job.base)
    if job.base == "rewritten":
        # 每次的文件内容都不同，把课程这份实现的散列记下来也没有用。写成赋值，去掉注释再算也一样
        mark = f'\n_mark = "{uuid4().hex}"\n'
        for path in (root / "session_app").rglob("*.py"):
            with path.open("a", encoding="utf-8") as file:
                file.write(mark)


def run_jobs(
    target: Path,
    jobs: Sequence[Job],
    *,
    limit: float = TIME_LIMIT,
    stop_at_failure: bool = False,
    first_must_pass: bool = True,
    workers: int = WORKERS,
    fork: bool = True,
) -> dict[Job, Run]:
    """每一份在自己的进程里跑。第一份没通过，或者合计超过 limit 秒时，没跑到的没有结果。

    stop_at_failure 让错误实现上的测试跑到第一处失败就停。
    """
    with TemporaryDirectory(prefix="mll-pytest-") as folder:
        top = Path(folder)
        tasks: list[dict[str, object]] = []
        places: dict[Job, Path] = {}
        for index, job in enumerate(jobs):
            first = replace(job, again=False)
            if job.again and first in places:
                places[job] = places[first]
            else:
                # 目录名不带次序，测试不能靠它猜出跑的是哪一份
                places[job] = Path(mkdtemp(prefix="run-", dir=top))
                prepare(places[job], target, job)
            tasks.append(
                {
                    "root": str(places[job]),
                    "order": job.order,
                    # 换上错误实现后停不下来的测试也算发现了错误，不用等太久
                    "timeout": 10 if job.mutation is None else 5,
                    "stop_at_failure": stop_at_failure and job.mutation is not None,
                    "report": str(top / f"report-{index}.json"),
                }
            )
        plan = {
            "jobs": tasks,
            "workers": workers,
            "limit": limit,
            "first_must_pass": first_must_pass,
            "fork": fork and hasattr(os, "fork"),
        }
        process = run_plan(top, plan)
        runs: dict[Job, Run] = {}
        for index, job in enumerate(jobs):
            path = top / f"report-{index}.json"
            if path.is_file():
                report = cast(Report, json.loads(path.read_text(encoding="utf-8")))
                runs[job] = Run(**report)
            elif index == 0:
                lines = (process.stdout + process.stderr).strip().splitlines()[-10:]
                runs[job] = Run([], [], [], process.returncode, "\n".join(lines))
        return runs


def run_plan(top: Path, plan: dict[str, object]) -> PythonResult:
    path = top / "plan.json"
    path.write_text(json.dumps(plan), encoding="utf-8")
    return run_python(
        [str(LESSON / "dev" / "pytest_runner.py"), str(path)],
        # 到时间由 pytest_runner 自己收尾，这里只防它也停不下来
        timeout=cast(float, plan["limit"]) + 10,
        cwd=top,
        env={
            "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1",
            "PYTEST_ADDOPTS": None,
            "PYTEST_PLUGINS": None,
            "PYTHONPATH": None,
            # 课程和测试已复制到无缓存的临时目录；复用已安装依赖的字节码。
            "PYTHONPYCACHEPREFIX": None,
            "PYTHONDONTWRITEBYTECODE": "1",
            # macOS 上 httpx 会去读系统的代理设置，fork 出来的进程不能调用那个系统库；
            # 有这个变量就不读了。这里的请求都不出本机，不需要代理。
            "NO_PROXY": "*",
        },
    )


# 正序和倒序让首尾两条先跑，再从中间抽三个起点，每次都保留完整的测试集
SHUFFLES: tuple[Order, ...] = ("reverse", "shuffle", "1/4", "2/4", "3/4")
ORDERS = [Job(order=order) for order in SHUFFLES]
JOBS = [
    CORRECT,
    AGAIN,
    REWRITTEN_CORRECT,
    *ORDERS,
    *(Job(base, mutation) for mutation in ALL_MUTATIONS for base in ("shipped", "rewritten")),
]


def order_label(job: Job, run: Run) -> str:
    if job.again:
        return "在同一个目录里再跑一次"
    names = {"reverse": "倒序", "shuffle": "打乱顺序"}
    return names.get(job.order) or f"从 {run.cases[0] if run.cases else '中间一条'} 开始跑"


class Judged:
    """一次跑完判题要用的全部结果。"""

    def __init__(self, target: Path) -> None:
        self.target = target
        self.deadline = time.monotonic() + TIME_LIMIT
        self.runs = run_jobs(target, JOBS, stop_at_failure=True)
        self.baseline = self.runs[CORRECT]
        self.checked: set[Job] = set()

    @property
    def remaining(self) -> float:
        return max(self.deadline - time.monotonic(), 1)

    def run(self, job: Job, good: Callable[[Run], bool]) -> Run:
        """返回一份的结果。

        几份同时跑，测试用了固定的端口或文件时会互相影响，所以不符合预期、
        又不是全部通过的，单独再跑一次作准。
        """
        result = self.runs.get(job)
        if result is None:
            raise AssertionError(self.describe_slow())
        if good(result) or result.passed or job in self.checked:
            return result
        if result.changed_cases(self.baseline) or self.remaining < 10:
            return result
        self.checked.add(job)
        # again 要先在同一个目录里跑一次
        jobs = [replace(job, again=False), job] if job.again else [job]
        alone = run_jobs(
            self.target,
            jobs,
            limit=self.remaining,
            stop_at_failure=True,
            first_must_pass=False,
            workers=1,
            fork=False,
        )
        self.runs[job] = alone.get(job, result)
        return self.runs[job]

    def describe_slow(self) -> str:
        durations = sorted(self.baseline.durations.items(), key=lambda item: -item[1])
        slowest = "、".join(f"{name}（{seconds:.1f} 秒）" for name, seconds in durations[:3])
        total, missing = len(JOBS), len(JOBS) - len(self.runs)
        return explain(
            f"你的测试太慢，没能判完：它们要对着 {total} 份实现各跑一遍，"
            f"合计超过了 {TIME_LIMIT} 秒，还有 {missing} 份没跑到。先把最慢的几条改快",
            expected=f"整套测试跑一遍在几秒以内，{total} 遍合计不超过 {TIME_LIMIT} 秒",
            actual=f"在正确的实现上跑一遍用了 {self.baseline.seconds:.1f} 秒，最慢的是 {slowest}",
        )

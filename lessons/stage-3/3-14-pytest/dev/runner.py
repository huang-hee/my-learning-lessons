from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from shutil import copy2, copytree, ignore_patterns
from tempfile import TemporaryDirectory
from typing import Literal, TypedDict, cast

from lesson_kit import run_python

from dev.mutants import Mutation

LESSON = Path(__file__).resolve().parents[1]
STARTER = LESSON / "starter"
type Order = Literal["normal", "reverse", "shuffle"] | int
IGNORED = ignore_patterns("__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", "*.pyc")
FAILURE_PHASE = {"setup": "夹具准备失败", "call": "测试失败", "teardown": "夹具清理失败"}
SPECIAL_OUTCOME = {
    "skipped": "跳过",
    "xfailed": "预期失败（XFAIL）",
    "xpassed": "意外通过（XPASS）",
}


class Report(TypedDict):
    cases: list[str]
    collection_errors: list[tuple[str, str]]
    reports: list[tuple[str, str, str, str]]


@dataclass(frozen=True, slots=True)
class Run:
    cases: list[str]
    collection_errors: list[tuple[str, str]]
    reports: list[tuple[str, str, str, str]]
    code: int
    output: str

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
        return (
            self.code == 1 and self.completed and bool(self.failures) and self.same_cases(baseline)
        )

    def same_cases(self, other: Run) -> bool:
        return Counter(self.cases) == Counter(other.cases)

    def describe(self) -> str:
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


def describe_issue(label: str, name: str, detail: str) -> str:
    summary = f"{label}：{name}"
    return f"{summary}（{detail}）" if detail else summary


def prepare(root: Path, target: Path, mutation: Mutation | None = None) -> None:
    copytree(STARTER / "session_app", root / "session_app", ignore=IGNORED)
    copy2(STARTER / "pytest.ini", root / "pytest.ini")
    specs = target / "specs"
    if specs.is_dir():
        copytree(specs, root / "specs", ignore=IGNORED)
    else:
        (root / "specs").mkdir()
    if mutation is not None:
        mutation.apply(root / "session_app")


def run(root: Path, order: Order = "normal") -> Run:
    report_path = root / ".pytest-results.json"
    report_path.unlink(missing_ok=True)
    result = run_python(
        [str(LESSON / "dev" / "pytest_runner.py"), str(report_path), str(order)],
        timeout=12,
        cwd=root,
        env={
            "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1",
            "PYTEST_ADDOPTS": None,
            "PYTEST_PLUGINS": None,
            "PYTHONPATH": None,
            # 课程和测试已复制到无缓存的临时目录；复用已安装依赖的字节码。
            "PYTHONPYCACHEPREFIX": None,
            "PYTHONDONTWRITEBYTECODE": "1",
        },
    )
    report: Report = {"cases": [], "collection_errors": [], "reports": []}
    if report_path.is_file():
        report = cast(Report, json.loads(report_path.read_text(encoding="utf-8")))
    output = "\n".join((result.stdout + result.stderr).strip().splitlines()[-10:])
    return Run(
        report["cases"],
        report["collection_errors"],
        report["reports"],
        result.returncode,
        output.replace(str(root), "."),
    )


def run_variant(target: Path, mutation: Mutation | None = None, *, order: Order = "normal") -> Run:
    with TemporaryDirectory(prefix="mll-pytest-") as folder:
        root = Path(folder)
        prepare(root, target, mutation)
        return run(root, order)

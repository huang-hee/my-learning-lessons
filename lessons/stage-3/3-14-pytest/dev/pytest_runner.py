"""在独立进程中运行一份学习者测试，记录收集结果和各阶段的状态。"""

import json
import random
import sys
from pathlib import Path

import pytest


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
    else:
        message = report.longreprtext.rpartition("\n")[-1].removeprefix("E   ")
    first_line = message.partition("\n")[0].strip()
    return first_line if len(first_line) <= 180 else first_line[:177] + "…"


class Results:
    def __init__(self, order: str) -> None:
        self.order = order
        self.collected: list[str] = []
        self.collection_errors: list[tuple[str, str]] = []
        self.reports: list[tuple[str, str, str, str]] = []

    @pytest.hookimpl(trylast=True)
    def pytest_collection_modifyitems(self, items: list[pytest.Item]) -> None:
        original = list(items)
        if self.order == "reverse":
            items.reverse()
        elif self.order == "shuffle":
            random.Random(314).shuffle(items)
            if len(items) > 1 and items == original:
                items.append(items.pop(0))
        elif items and self.order.isdecimal():
            first = int(self.order) % len(items)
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
        self.reports.append((report.nodeid, report.when, outcome, detail))


def main() -> int:
    report_path, order = sys.argv[1:]
    results = Results(order)
    code = pytest.main(
        [
            "-c",
            "pytest.ini",
            "-p",
            "pytest_asyncio.plugin",
            "-p",
            "pytest_cov.plugin",
            "-p",
            "no:cacheprovider",
            "--basetemp",
            ".pytest-tmp",
            "--tb=short",
            "-q",
            "specs",
        ],
        plugins=[results],
    )
    Path(report_path).write_text(
        json.dumps(
            {
                "cases": results.collected,
                "collection_errors": results.collection_errors,
                "reports": results.reports,
            }
        ),
        encoding="utf-8",
    )
    return int(code)


if __name__ == "__main__":
    raise SystemExit(main())

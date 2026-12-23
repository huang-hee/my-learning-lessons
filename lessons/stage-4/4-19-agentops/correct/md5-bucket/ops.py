"""上线之后的几条规则：留哪些追踪、谁用新版、什么时候告警、能不能放行。"""

# region imports
import argparse
import hashlib
import sys
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from metrics import Metrics
from replay import Report, load_report
from store import Task

# endregion imports


# region position
def position(key: str) -> float:
    """md5 分成一万个桶。"""
    return int(hashlib.md5(key.encode()).hexdigest(), 16) % 10_000 / 10_000


# endregion position


# region keep
def keep(task: Task, rate: float) -> bool:
    """有步骤出错的全留，其他的按比例留。"""
    failed = "error" in {step.status for step in task.spans}
    return failed or task.status == "refused" or position(f"trace/{task.run_id}") < rate


# endregion keep


# region pick-version
def pick_version(user_id: str, experiment: str, percent: float) -> Literal["new", "old"]:
    """灰度分流。"""
    return "new" if position(f"{user_id}@{experiment}") < percent / 100 else "old"


# endregion pick-version


# region rules
@dataclass(frozen=True)
class Rule:
    signal: Literal["failure_rate", "refusal_rate", "cost_per_task"]
    above: float  # 至少要高过这个数
    times: float  # 还要高过平时的几倍
    ceiling: float | None = None  # 高过这个数，不看平时也报
    min_tasks: int = 20  # 样本不够时不下结论


RULES = (
    Rule("failure_rate", above=0.05, times=2, ceiling=0.5),
    Rule("refusal_rate", above=0.05, times=2, ceiling=0.5),
    Rule("cost_per_task", above=0, times=1.5),
)
# endregion rules


# region alerts
def check_alerts(recent: Metrics, usual: Metrics, rules: Sequence[Rule] = RULES) -> list[str]:
    """三个条件都满足的信号。"""

    def fired(rule: Rule) -> bool:
        value, normal = getattr(recent, rule.signal), getattr(usual, rule.signal)
        count = recent.tasks if rule.signal == "cost_per_task" else recent.settled
        if value is None or count < rule.min_tasks:
            return False
        if rule.ceiling is not None and value > rule.ceiling:
            return True
        return normal is not None and value > max(rule.above, float(normal) * rule.times)

    return [rule.signal for rule in rules if fired(rule)]


# endregion alerts


# region gate
@dataclass(frozen=True)
class Decision:
    allowed: bool
    reasons: tuple[str, ...]


def gate(report: Report, must_pass: Collection[str], token_limit: int) -> Decision:
    """新版能不能上线，附全部原因。"""
    passed = {row.case_id for row in report.rows if row.after.passed}
    reasons = [f"{case_id} 没有通过，或者没有测" for case_id in must_pass if case_id not in passed]
    reasons += [
        f"{row.case_id} 的用量是 {row.after.tokens}"
        for row in report.rows
        if row.after.tokens is None or row.after.tokens > token_limit
    ]
    if len(passed) < sum(row.before.passed for row in report.rows):
        reasons.append("通过数变少了")
    return Decision(allowed=not reasons, reasons=tuple(reasons))


# endregion gate


# region main
def main(argv: Sequence[str] | None = None) -> int:
    """给 CI 用：放行时退出码 0，阻止时退出码 1。"""
    parser = argparse.ArgumentParser(description="按回归报告决定新版能不能上线")
    parser.add_argument("report", type=Path)
    parser.add_argument("--must-pass", nargs="*", default=[], metavar="题号")
    parser.add_argument("--token-limit", type=int, required=True)
    args = parser.parse_args(argv)

    decision = gate(load_report(args.report), args.must_pass, args.token_limit)
    print("放行" if decision.allowed else "阻止")
    for reason in decision.reasons:
        print(f"- {reason}")
    return 0 if decision.allowed else 1


if __name__ == "__main__":
    sys.exit(main())
# endregion main

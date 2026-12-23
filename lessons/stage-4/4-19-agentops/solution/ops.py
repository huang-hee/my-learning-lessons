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
    """把一个字符串固定地放到 0 到 1 之间的某个位置。哪台机器、哪次启动，算出来都一样。"""
    digest = hashlib.sha256(key.encode("utf-8")).digest()
    return int.from_bytes(digest[:8]) / 2**64


# endregion position


# region keep
def keep(task: Task, rate: float) -> bool:
    """这次任务的追踪留不留。出错和拒答的全留，其他的留下 rate 这么多。"""
    if task.status == "refused" or any(step.status == "error" for step in task.spans):
        return True
    return position(task.run_id) < rate


# endregion keep


# region pick-version
def pick_version(user_id: str, experiment: str, percent: float) -> Literal["new", "old"]:
    """灰度分流。experiment 不同，被选中的用户也不同。"""
    return "new" if position(f"{experiment}:{user_id}") * 100 < percent else "old"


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
    """返回触发了告警的信号。recent 是最近这个窗口，usual 是拿来对照的平时。"""
    alerts: list[str] = []
    for rule in rules:
        value, normal = getattr(recent, rule.signal), getattr(usual, rule.signal)
        samples = recent.tasks if rule.signal == "cost_per_task" else recent.settled
        if samples < rule.min_tasks or value is None:
            continue
        far_too_high = rule.ceiling is not None and value > rule.ceiling
        above_normal = normal is not None and value > float(normal) * rule.times
        if far_too_high or (value > rule.above and above_normal):
            alerts.append(rule.signal)
    return alerts


# endregion alerts


# region gate
@dataclass(frozen=True)
class Decision:
    allowed: bool
    reasons: tuple[str, ...]  # 阻止的原因，放行时是空的


def gate(report: Report, must_pass: Collection[str], token_limit: int) -> Decision:
    """新版能不能上线。列出全部原因：和某道题有关的写明题号，通过的题变少时写「通过数」。"""
    after = {row.case_id: row.after for row in report.rows}
    reasons: list[str] = []
    for case_id in sorted(must_pass):
        if case_id not in after:
            reasons.append(f"必过题 {case_id} 不在报告里")
        elif not after[case_id].passed:
            reasons.append(f"必过题 {case_id} 没有通过")
    for case_id, result in after.items():
        if result.tokens is None:
            reasons.append(f"{case_id} 没有上报用量，不知道有没有超")
        elif result.tokens > token_limit:
            reasons.append(f"{case_id} 用了 {result.tokens} token，上限 {token_limit}")
    before_passed = sum(row.before.passed for row in report.rows)
    after_passed = sum(row.after.passed for row in report.rows)
    if after_passed < before_passed:
        reasons.append(f"通过数从 {before_passed} 降到 {after_passed}")
    return Decision(not reasons, tuple(reasons))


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

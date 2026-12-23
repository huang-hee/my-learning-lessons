"""看追踪。python view.py traces.jsonl 列出任务和指标。

后面再写 run_id 或 trace_id 的前几位，就看那一次任务的步骤树。
"""

import sys
from collections.abc import Sequence
from decimal import Decimal
from pathlib import Path
from unicodedata import east_asian_width

from metrics import PRICES, Metrics, cost_of, summarize, token_split
from store import Task, group_tasks, load
from tracing import Span

BAR = 18
LABELS = {"run": "运行", "model": "模型", "tool": "工具", "approval": "等人确认"}
KINDS = {"fresh": "未命中", "cache_read": "读缓存", "cache_write": "写缓存", "output": "输出"}


def pad(text: str, width: int) -> str:
    """汉字占两格。"""
    used = sum(2 if east_asian_width(char) in "WF" else 1 for char in text)
    return text + " " * max(width - used, 1)


def yuan(cost: Decimal | None) -> str:
    return "未知" if cost is None else f"{cost:.6f} 元"


def percent(rate: float | None) -> str:
    return "没有样本" if rate is None else f"{rate:.1%}"


# region tree
def label(step: Span) -> str:
    if step.kind in ("request", "execution"):
        verb = "请求" if step.kind == "request" else "执行"
        return f"第 {step.attributes.get('attempt')} 次{verb}"
    return f"{LABELS[step.kind]} {step.name}"


def note(step: Span) -> str:
    """行尾的说明：出了什么错，用了多少，谁怎么决定的。"""
    if step.kind == "approval":
        keys = ("decision", "decided_by", "changed")
        found = [str(step.attributes[key]) for key in keys if key in step.attributes]
        return " ".join(found) or "还没有决定"
    if step.status != "ok":
        return step.error or step.status
    if step.kind != "request":
        return ""
    split = token_split(step)
    if split is None:
        return "没有上报用量"
    used = " ".join(f"{KINDS[key]} {count}" for key, count in split.items() if count)
    return f"{used}，{yuan(cost_of(split))}"


def bar(step: Span, began_ms: float, scale: float) -> str:
    """和性能面板一样：从左往右是时间，条有多长就花了多久。"""
    start = int((step.started_at_ms - began_ms) * scale)
    length = max(round(step.duration_ms * scale), 1)
    return " " * min(start, BAR - 1) + "█" * min(length, BAR)


def tree_lines(task: Task) -> list[str]:
    """最上面一层是每一段，和中间等人的时间。时间条从第一段开始算。"""
    if not task.segments:
        return []
    known = {step.span_id for step in task.spans}
    children: dict[str | None, list[Span]] = {}
    for step in sorted(task.spans, key=lambda step: step.seq):
        # 上级那一行丢了的，放到最上面一层，不能悄悄不显示
        children.setdefault(step.parent_id if step.parent_id in known else None, []).append(step)
    began_ms = task.segments[0].started_at_ms
    scale = BAR / max(task.ended_at_ms - began_ms, 0.001)
    lines: list[str] = []

    def walk(step: Span, prefix: str, branch: str, below: str) -> None:
        text = pad(f"{prefix}{branch}{label(step)}", 25) + f"{step.duration_ms:5.0f} ms  "
        lines.append(f"{text}{pad(bar(step, began_ms, scale), BAR + 2)}{note(step)}".rstrip())
        inner = children.get(step.span_id, [])
        for number, child in enumerate(inner, 1):
            last = number == len(inner)
            walk(child, prefix + below, "└─ " if last else "├─ ", "   " if last else "│  ")

    for top in children[None]:
        walk(top, "", "", "")
    return lines


# endregion tree


# region table
def table_lines(tasks: Sequence[Task]) -> list[str]:
    columns = (("任务", 10), ("版本", 12), ("结果", 18), ("耗时", 12), ("请求", 6), ("工具", 6))
    lines = ["".join(pad(name, width) for name, width in columns) + "费用"]
    for task in tasks:
        one = summarize([task])
        kinds = [step.kind for step in task.spans]
        cells = (
            task.run_id[:8],
            task.about("prompt_version"),
            task.status,
            f"{task.duration_ms:.0f} ms",
            str(kinds.count("request")),
            str(kinds.count("tool")),
        )
        row = "".join(pad(cell, width) for cell, (_, width) in zip(cells, columns, strict=True))
        lines.append(row + yuan(one.cost_per_task) + (" 以上" if one.unreported else ""))
    return lines


# endregion table


# region summary
def summary_lines(metrics: Metrics) -> list[str]:
    def ms(value: float | None) -> str:
        return "没有样本" if value is None else f"{value:.0f} ms"

    average = metrics.tokens_per_task
    lines = [
        f"任务 {metrics.tasks} 次，有结论的 {metrics.settled} 次",
        f"成功 {percent(metrics.success_rate)}　失败 {percent(metrics.failure_rate)}"
        f"　拒答 {percent(metrics.refusal_rate)}",
        f"耗时 P50 {ms(metrics.p50_ms)}　P95 {ms(metrics.p95_ms)}",
        f"每次任务 {'未知' if average is None else f'{average:.0f} token'}"
        f"　{yuan(metrics.cost_per_task)}　没上报用量的请求 {metrics.unreported} 次",
        f"工具失败 {percent(metrics.tool_failure_rate)}",
    ]
    if metrics.p50_wait_ms is not None:
        lines.insert(3, f"等人确认 P50 {ms(metrics.p50_wait_ms)}，不算在上面的耗时里")
    return lines


def spend_lines(metrics: Metrics) -> list[str]:
    """钱花在哪一种 token 上。"""
    lines = []
    for key, count in metrics.split.items():
        cost = cost_of({key: count})
        lines.append(
            f"{pad(KINDS[key], 8)}{count:7d} token  {PRICES[key]:>4} 元/百万  {yuan(cost)}"
        )
    return lines


# endregion summary


# region find
def find(tasks: Sequence[Task], number: str) -> list[Task]:
    """按编号的前几位找。run_id 对得上，或者有一步是那次网络请求带来的。"""
    return [
        task
        for task in tasks
        if task.run_id.startswith(number)
        or any(step.trace_id.startswith(number) for step in task.spans)
    ]


# endregion find


def main(argv: Sequence[str]) -> int:
    if not 1 <= len(argv) <= 2:
        print(__doc__)
        return 2
    tasks = group_tasks(load(Path(argv[0])))
    if len(argv) == 1:
        metrics = summarize(tasks)
        lines = [*table_lines(tasks), "", *summary_lines(metrics), "", *spend_lines(metrics)]
        print("\n".join(lines))
        return 0
    found = find(tasks, argv[1])
    if len(found) != 1:
        print(f"以 {argv[1]} 开头的任务有 {len(found)} 个")
        return 1
    print("\n".join(tree_lines(found[0])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

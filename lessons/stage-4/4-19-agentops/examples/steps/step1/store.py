"""追踪的存放：一行一个步骤的 JSONL 文件，以及读回来按任务分组。"""

import json
import logging
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path

from tracing import Span

logger = logging.getLogger(__name__)


# region jsonl
def to_line(step: Span) -> str:
    row = asdict(step)
    row["started_at_ms"] = round(step.started_at_ms, 3)
    row["duration_ms"] = round(step.duration_ms, 3)
    return json.dumps(row, ensure_ascii=False)


class JsonlFile:
    """追加写入。一段里的几行一起写，不会和别的任务交错。"""

    def __init__(self, path: Path) -> None:
        self.path = path

    def write(self, spans: Sequence[Span]) -> None:
        text = "".join(to_line(step) + "\n" for step in spans)
        with self.path.open("a", encoding="utf-8") as file:
            file.write(text)


def load(path: Path) -> list[Span]:
    """读回全部步骤。写到一半进程被杀，会留下读不懂的行，跳过并说明有几行。"""
    spans, broken = [], 0
    with path.open(encoding="utf-8") as file:
        for line in filter(str.strip, file):
            try:
                spans.append(Span(**json.loads(line)))
            except (ValueError, TypeError):
                broken += 1
    if broken:
        logger.warning("%s 里有 %d 行读不懂，已跳过", path.name, broken)
    return spans


# endregion jsonl


# region task
# 还没有结论，或者是用户自己停下的，不算成功也不算失败
UNSETTLED = frozenset({"running", "waiting_approval", "uncertain_write", "cancelled"})


@dataclass(frozen=True)
class Task:
    """一次任务的全部步骤，按 run_id 归到一起。停几次、接着跑几次，都是这一份。"""

    run_id: str
    spans: tuple[Span, ...]

    @property
    def segments(self) -> list[Span]:
        """每次从开始（或接着跑）到停下，是一段。"""
        found = [step for step in self.spans if step.kind == "run"]
        return sorted(found, key=lambda step: step.seq)

    @property
    def approvals(self) -> list[Span]:
        return [step for step in self.spans if step.kind == "approval"]

    @property
    def status(self) -> str:
        """最后一次停下时的 Run.status。"""
        return str(self.segments[-1].attributes.get("run_status", "running"))

    @property
    def settled(self) -> bool:
        return self.status not in UNSETTLED

    @property
    def duration_ms(self) -> float:
        """几段相加，中间等人的时间不算。"""
        return sum(step.duration_ms for step in self.segments)

    @property
    def ended_at_ms(self) -> float:
        last = self.segments[-1]
        return last.started_at_ms + last.duration_ms

    def about(self, key: str) -> str:
        return str(self.segments[-1].attributes.get(key, ""))


def group_tasks(spans: Iterable[Span]) -> list[Task]:
    """按 run_id 分组，按开始的先后排。同一个步骤写过两次时，以后写的为准。"""
    groups: dict[str, dict[str, Span]] = {}
    for step in spans:
        groups.setdefault(step.run_id, {})[step.span_id] = step
    tasks = [Task(run_id, tuple(steps.values())) for run_id, steps in groups.items()]
    complete = [task for task in tasks if task.segments]  # 没有 run 步骤，说明文件不完整
    return sorted(complete, key=lambda task: task.segments[0].started_at_ms)


# endregion task


# region recent
def recent(tasks: Iterable[Task], *, until_ms: float, minutes: float) -> list[Task]:
    """窗口：在 until_ms 之前的这几分钟里结束的任务。"""
    since_ms = until_ms - minutes * 60_000
    return [task for task in tasks if since_ms < task.ended_at_ms <= until_ms]


# endregion recent

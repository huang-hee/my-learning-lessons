"""回放对照：同一套题，两个版本各跑一遍，逐题比较。"""

import json
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal


# region replay-types
@dataclass(frozen=True)
class Answer:
    text: str | None  # None 表示拒答
    source: str | None  # 依据来自哪里：工具调用，或者文档的哪一节


@dataclass(frozen=True)
class Case:
    case_id: str
    question: str
    expected: Answer


@dataclass(frozen=True)
class Result:
    case_id: str
    answer: Answer
    tokens: int | None  # None 表示有请求没上报用量


@dataclass(frozen=True)
class Replay:
    """一个版本把整套题跑了一遍。除了提示词，其他条件都要写清楚。"""

    prompt_version: str
    model: str
    corpus_version: str  # 资料、工具数据的版本
    dataset_version: str  # 评测题的版本
    settings_version: str  # 温度、输出上限这些参数
    results: tuple[Result, ...]


# endregion replay-types


# region report-types
@dataclass(frozen=True)
class Measurement:
    passed: bool
    tokens: int | None


@dataclass(frozen=True)
class Change:
    case_id: str
    before: Measurement
    after: Measurement
    outcome: Literal["improved", "regressed", "stable_pass", "stable_fail"]


@dataclass(frozen=True)
class Report:
    before_version: str
    after_version: str
    rows: tuple[Change, ...]


# endregion report-types


# region compare-inputs
def comparable_results(
    cases: Sequence[Case], baseline: Replay, candidate: Replay
) -> tuple[dict[str, Result], dict[str, Result]]:
    """条件不同、题目对不上时拒绝比较，返回按题号索引的两份结果。"""
    if baseline.prompt_version == candidate.prompt_version:
        raise ValueError("请选择不同的提示词版本")
    for field in ("model", "corpus_version", "dataset_version", "settings_version"):
        if getattr(baseline, field) != getattr(candidate, field):
            raise ValueError(f"回放条件不同：{field}")
    ids = {case.case_id for case in cases}
    if not ids or len(ids) != len(cases):
        raise ValueError("评测集必须非空且用例 ID 唯一")
    before = {result.case_id: result for result in baseline.results}
    after = {result.case_id: result for result in candidate.results}
    for index, replay in ((before, baseline), (after, candidate)):
        if index.keys() != ids or len(index) != len(replay.results):
            raise ValueError(f"{replay.prompt_version} 的回放须与评测集逐题对应")
    return before, after


# endregion compare-inputs


# region compare
def compare_versions(cases: Sequence[Case], baseline: Replay, candidate: Replay) -> Report:
    before, after = comparable_results(cases, baseline, candidate)
    rows: list[Change] = []
    for case in cases:
        old, new = before[case.case_id], after[case.case_id]
        was, now = (result.answer == case.expected for result in (old, new))
        outcome: Literal["improved", "regressed", "stable_pass", "stable_fail"]
        if was == now:
            outcome = "stable_pass" if now else "stable_fail"
        else:
            outcome = "improved" if now else "regressed"
        rows.append(
            Change(
                case.case_id, Measurement(was, old.tokens), Measurement(now, new.tokens), outcome
            )
        )
    return Report(baseline.prompt_version, candidate.prompt_version, tuple(rows))


# endregion compare


# region report-file
def save_report(report: Report, path: Path) -> None:
    text = json.dumps(asdict(report), ensure_ascii=False, indent=2)
    path.write_text(text + "\n", encoding="utf-8")


def load_report(path: Path) -> Report:
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = tuple(
        Change(
            row["case_id"],
            Measurement(**row["before"]),
            Measurement(**row["after"]),
            row["outcome"],
        )
        for row in data["rows"]
    )
    return Report(data["before_version"], data["after_version"], rows)


# endregion report-file

from __future__ import annotations

import json
from functools import partial
from pathlib import Path
from types import ModuleType
from typing import TYPE_CHECKING

from lesson_kit import assert_equal, assert_raises, run_python, target_dir

if TYPE_CHECKING:
    from evaluation import Case, Observation


def cases() -> list[Case]:
    return [
        {"id": "direct", "question": "广州住宿上限？", "expected_chunk": "guangzhou:v1:2"},
        {
            "id": "paraphrase",
            "question": "广州过夜最多报多少？",
            "expected_chunk": "guangzhou:v1:2",
        },
        {"id": "unknown", "question": "深圳住宿上限？", "expected_chunk": None},
        {"id": "outside", "question": "哪些费用能报到境外？", "expected_chunk": None},
    ]


def baseline_run() -> list[Observation]:
    return [
        {"id": "direct", "retrieved": ["guangzhou:v1:2"], "status": "answered", "cost_micros": 3},
        {
            "id": "paraphrase",
            "retrieved": ["guangzhou:v1:3", "guangzhou:v1:2"],
            "status": "answered",
            "cost_micros": 2,
        },
        {"id": "unknown", "retrieved": [], "status": "refused", "cost_micros": 0},
        {
            "id": "outside",
            "retrieved": ["guangzhou:v1:2"],
            "status": "refused",
            "cost_micros": 0,
        },
    ]


def test_pairing(evaluation: ModuleType) -> None:
    """按样本 ID 配对，报告行沿用评测集顺序"""
    labeled, before = cases(), baseline_run()
    after = list(reversed(before))
    pairs = evaluation.pair_results(labeled, before[1:] + before[:1], after)
    assert_equal(
        "基线和候选的文件顺序各不相同，每行仍应对应同一个样本",
        expected=list(zip(labeled, before, before, strict=True)),
        actual=pairs,
    )


def test_invalid_dataset(evaluation: ModuleType) -> None:
    """拒绝空评测集、单组评测集和重复样本 ID"""
    labeled, before = cases(), baseline_run()
    for invalid, label in [
        ([], "空评测集没有可用的统计分母"),
        (labeled[:2], "只有应作答题时没有办法衡量正确拒答率"),
        (labeled[2:], "只有应拒答题时没有办法衡量检索命中率"),
        ([*labeled, labeled[0]], "重复样本 ID 会让同一题被重复计数"),
    ]:
        assert_raises(
            ValueError,
            partial(evaluation.pair_results, invalid, before, before),
            note=label,
        )


def test_run_coverage(evaluation: ModuleType) -> None:
    """基线和候选都必须完整且各自只包含每题一次"""
    labeled, before = cases(), baseline_run()
    extra: Observation = {**before[-1], "id": "not-in-dataset"}
    examples = [
        (before[:-1], "少了一道应拒答题"),
        ([*before, before[0]], "重复记录同一道题"),
        ([*before[:-1], extra], "记录数相同但换了一道题"),
        ([*before, extra], "多记录了一道题"),
    ]
    for invalid, label in examples:
        assert_raises(
            ValueError,
            partial(evaluation.pair_results, labeled, invalid, before),
            note=f"基线{label}时应阻止配对",
        )
        assert_raises(
            ValueError,
            partial(evaluation.pair_results, labeled, before, invalid),
            note=f"候选{label}时应阻止配对",
        )


def test_hits_in_top_two(evaluation: ModuleType) -> None:
    """只在应作答题的前两条检索结果中统计命中"""
    observed = baseline_run()
    observed[0]["retrieved"] = ["a", "b", "guangzhou:v1:2"]
    observed[2]["retrieved"] = ["guangzhou:v1:2"]
    actual = evaluation.score(list(zip(cases(), observed, strict=True)))
    assert_equal(
        "正确证据排在第三位时算未命中，应拒答题也不计入命中分母",
        expected={"hits": 1, "total": 2, "rate": 0.5},
        actual=actual["hit_at_2"],
    )


def test_refusal_rates(evaluation: ModuleType) -> None:
    """分别按应拒答题和应作答题计算正确拒答率与误拒答率"""
    observed = baseline_run()
    observed[0]["status"] = "refused"
    labeled = cases()
    labeled.pop(1)
    observed.pop(1)
    observed[1]["status"] = "answered"
    actual = evaluation.score(list(zip(labeled, observed, strict=True)))
    assert_equal(
        "正确拒答的分母是两道应拒答题，误拒答的分母是一道应作答题",
        expected=({"hits": 1, "total": 2, "rate": 0.5}, {"hits": 1, "total": 1, "rate": 1.0}),
        actual=(actual["correct_refusal"], actual["false_refusal"]),
    )


def test_cost_includes_all_samples(evaluation: ModuleType) -> None:
    """用全部样本计算总成本和单题平均成本"""
    observed = baseline_run()
    observed[-1]["cost_micros"] = 4
    actual = evaluation.score(list(zip(cases(), observed, strict=True)))
    assert_equal(
        "应拒答题也有成本，平均值的分母是全部样本",
        expected={"total_micros": 9, "average_micros": 2.25},
        actual=actual["cost"],
    )


def test_report(evaluation: ModuleType) -> None:
    """报告保留两版指标和逐题记录，列出所有退化指标"""
    labeled, before, after = cases(), baseline_run(), baseline_run()
    after[0]["retrieved"] = []
    after[1]["status"] = "refused"
    after[2]["status"] = "answered"
    after[3]["cost_micros"] = 1
    pairs = list(zip(labeled, before, after, strict=True))

    actual = evaluation.evaluate(labeled, before, list(reversed(after)))
    assert_equal("报告应保留评测集顺序和每题两版记录", expected=pairs, actual=actual["rows"])
    assert_equal(
        "报告应保留基线和候选各自的指标",
        expected=(
            evaluation.score(list(zip(labeled, before, strict=True))),
            evaluation.score(list(zip(labeled, after, strict=True))),
        ),
        actual=(actual["baseline"], actual["candidate"]),
    )
    assert_equal(
        "命中和正确拒答减少、误拒答和总成本增加都是退化，一次报告所有指标",
        expected=["correct_refusal", "cost", "false_refusal", "hit_at_2"],
        actual=sorted(actual["regressions"]),
    )

    for metric, index in [
        ("hit_at_2", 0),
        ("correct_refusal", 2),
        ("false_refusal", 1),
        ("cost", 3),
    ]:
        one_change = baseline_run()
        one_change[index] = after[index]
        assert_equal(
            f"只有 {metric} 退化时应准确指出对应指标",
            expected=[metric],
            actual=evaluation.evaluate(labeled, before, one_change)["regressions"],
        )

    cheaper = baseline_run()
    cheaper[0]["cost_micros"] = 2
    assert_equal(
        "质量持平且成本下降时不存在退化",
        expected=[],
        actual=evaluation.evaluate(labeled, before, cheaper)["regressions"],
    )


def test_gate_exit_codes(tmp_path: Path) -> None:
    """门禁在通过、退化和输入错误时分别退出 0、1、2"""
    dataset = tmp_path / "cases.json"
    before = tmp_path / "before.json"
    after = tmp_path / "after.json"
    dataset.write_text(json.dumps(cases()), encoding="utf-8")
    before.write_text(json.dumps(baseline_run()), encoding="utf-8")

    def run(candidate_json: str, expected_code: int, label: str) -> None:
        after.write_text(candidate_json, encoding="utf-8")
        result = run_python(
            ["gate.py", str(dataset), str(before), str(after)],
            cwd=target_dir(),
            timeout=3,
        )
        assert_equal(
            f"{label}时检查 gate.py 的进程退出码",
            expected=expected_code,
            actual=result.returncode,
        )
        if expected_code == 2:
            assert_equal("输入错误时报告写入标准错误", expected=True, actual=bool(result.stderr))
            assert_equal("输入错误时不输出评测报告", expected="", actual=result.stdout)
        else:
            report = json.loads(result.stdout)
            assert_equal(
                "进程的通过或退化结论应与 JSON 报告一致",
                expected=expected_code == 1,
                actual=bool(report["regressions"]),
            )

    run(json.dumps(baseline_run()), 0, "结果持平")
    regressed = baseline_run()
    regressed[0]["retrieved"] = []
    run(json.dumps(regressed), 1, "检索命中率退化")
    run(json.dumps(baseline_run()[:-1]), 2, "缺少样本")
    run("{", 2, "JSON 无法解析")
    invalid = baseline_run()
    raw_invalid = [dict(row) for row in invalid]
    raw_invalid[0]["cost_micros"] = True
    run(json.dumps(raw_invalid), 2, "成本传入布尔值")

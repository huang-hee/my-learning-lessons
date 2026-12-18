import json
from dataclasses import asdict, replace
from functools import partial
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_raises, call_within


def make_run(ops: ModuleType, trace_id: str, *, retrieval_ok: bool, model_ok: bool | None) -> Any:
    return ops.Run(
        trace_id,
        "ops-review-7",
        "local-repeat",
        "reimburse-r3",
        51,
        10,
        24 if model_ok is not None else 0,
        retrieval_ok,
        model_ok,
        "课内虚构来信：电邮 test-only@example.invalid",
        "课内虚构回答：本次报销单 DEMO-RECEIPT-98",
        "课内虚构异常：诊断号 DEMO-DEBUG-29",
    )


def test_spans(ops: ModuleType) -> None:
    """在同一条 trace 中记录请求和两个子步骤的状态与耗时"""
    for retrieval_ok, model_ok, agent_status, retrieval_status, model_status in (
        (True, True, "ok", "ok", "ok"),
        (True, False, "error", "ok", "error"),
        (False, None, "error", "error", "skipped"),
    ):
        run = make_run(ops, "a-42", retrieval_ok=retrieval_ok, model_ok=model_ok)
        trace = call_within(partial(ops.build_trace, run), seconds=1)
        assert_equal("trace 的标识和版本要来自该次请求", expected="a-42", actual=trace.trace_id)
        assert_equal(
            "请求、检索和模型步骤各记录一次",
            expected=["agent", "model", "retrieval"],
            actual=sorted(span.name for span in trace.spans),
        )
        spans = {span.name: span for span in trace.spans}
        assert_equal(
            "分别记录整个请求、检索与模型（未运行记为 skipped）",
            expected={
                "agent": (agent_status, run.total_ms),
                "retrieval": (retrieval_status, run.retrieval_ms),
                "model": (model_status, run.model_ms),
            },
            actual={name: (span.status, span.elapsed_ms) for name, span in spans.items()},
        )
        root = spans["agent"]
        assert_equal(
            "两个子步骤都指向同一个请求步骤，三个步骤的 ID 分开",
            expected=(None, root.span_id, root.span_id, 3),
            actual=(
                root.parent_id,
                spans["retrieval"].parent_id,
                spans["model"].parent_id,
                len({span.span_id for span in trace.spans}),
            ),
        )


def test_trace_projection(ops: ModuleType) -> None:
    """导出追踪只保留允许的字段，丢弃原文和异常详情"""
    run = make_run(ops, "safe-3", retrieval_ok=True, model_ok=False)
    trace = call_within(partial(ops.build_trace, run), seconds=1)
    exported = asdict(trace)
    assert_equal(
        "只导出预定的追踪字段",
        expected={"trace_id", "prompt_version", "model", "corpus_version", "spans"},
        actual=set(exported),
    )
    assert_equal(
        "保留当时的版本和模型，帮助定位请求所用配置",
        expected=("ops-review-7", "local-repeat", "reimburse-r3"),
        actual=(trace.prompt_version, trace.model, trace.corpus_version),
    )
    assert_equal(
        "每个步骤只导出标识、名称、耗时和状态",
        expected=[{"span_id", "parent_id", "name", "elapsed_ms", "status"}] * 3,
        actual=[set(span) for span in exported["spans"]],
    )
    serialized = json.dumps(exported, ensure_ascii=False)
    assert_equal(
        "问题、回答和异常详情中的敏感片段也不能写进追踪字段，例如步骤 ID",
        expected=[],
        actual=[
            field
            for field, marker in (
                ("问题", "test-only@example.invalid"),
                ("回答", "DEMO-RECEIPT-98"),
                ("异常详情", "DEMO-DEBUG-29"),
            )
            if marker in serialized
        ],
    )


def test_feedback_join(ops: ModuleType) -> None:
    """反馈按 trace_id 找到唯一请求和对应的提示词版本"""
    a = ops.Trace("run-one", "prompt-r2", "mock", "docs-x", ())
    b = ops.Trace("run-two", "prompt-r9", "mock", "docs-x", ())
    for trace_id, helpful, traces, version, reason in (
        ("run-one", False, [b, a], "prompt-r2", "unconfirmed"),
        ("run-two", True, [a, b], "prompt-r9", "unconfirmed"),
        ("run-unknown", False, [b, a], None, "unmatched"),
        ("run-one", False, [b, a, replace(a, prompt_version="prompt-r0")], None, "unmatched"),
    ):
        feedback = ops.Feedback(trace_id, helpful, "课内虚构反馈原文")
        item = call_within(partial(ops.attribute_feedback, traces, feedback), seconds=1)
        assert_equal(
            "只匹配唯一 trace，找不到或有重复记录时保留反馈但标记未匹配",
            expected={
                "trace_id": trace_id,
                "helpful": helpful,
                "prompt_version": version,
                "reason": reason,
            },
            actual=asdict(item),
        )


def test_feedback_evidence(ops: ModuleType) -> None:
    """只按追踪里观察到的错误做初筛，缺少故障证据时保留未确认"""
    for retrieval, model, reason in (
        ("error", "skipped", "retrieval_error"),
        ("error", "error", "retrieval_error"),
        ("ok", "error", "model_error"),
        ("ok", "ok", "unconfirmed"),
    ):
        spans = (
            ops.Span("r", "a", "retrieval", 12, retrieval),
            ops.Span("m", "a", "model", 16, model),
        )
        traces = [ops.Trace("x-7", "prompt-11", "fixed-model", "docs-8", spans)]
        feedback = ops.Feedback("x-7", False, "用户猜是提示词的问题")
        item = call_within(partial(ops.attribute_feedback, traces, feedback), seconds=1)
        assert_equal(
            "优先标记检索错误，其次标记模型错误，没有步骤故障证据时保留未确认",
            expected=reason,
            actual=item.reason,
        )


def make_pair(ops: ModuleType) -> tuple[list[Any], Any, Any]:
    yes = ops.Answer("符合校验样本", "policy-v3#part")
    wrong_source = ops.Answer("符合校验样本", "policy-v1#part")
    refusal = ops.Answer(None, None)
    false_refusal = ops.Answer(None, "policy-v1#part")
    cases = [
        ops.Case("need-answer", "资料怎么规定？", yes),
        ops.Case("need-refusal", "规定之外怎么办？", refusal),
        ops.Case("same-ok", "资料的规定是什么？", yes),
        ops.Case("same-fail", "能确认这条规定吗？", yes),
    ]
    before = ops.Replay(
        "prompt-a",
        "local",
        "docs-v3",
        "bench-q5",
        "settings-3",
        (
            ops.Result("need-answer", wrong_source, 8, 3),
            ops.Result("need-refusal", refusal, 3, 5),
            ops.Result("same-ok", yes, 8, 2),
            ops.Result("same-fail", refusal, 6, 1),
        ),
    )
    after = replace(
        before,
        prompt_version="prompt-b",
        results=(
            ops.Result("same-fail", wrong_source, 4, 3),
            ops.Result("need-refusal", false_refusal, 12, 1),
            ops.Result("same-ok", yes, 2, 7),
            ops.Result("need-answer", yes, 5, 5),
        ),
    )
    return cases, before, after


def test_conditions(ops: ModuleType) -> None:
    """只比较提示词不同且回放条件一致的两批结果"""
    cases, before, after = make_pair(ops)
    for field, value in (
        ("prompt_version", before.prompt_version),
        ("model", "another-model"),
        ("corpus_version", "future"),
        ("dataset_version", "bench-q6"),
        ("settings_version", "another-setting"),
    ):
        mixed = replace(after, **{field: value})
        assert_raises(
            ValueError,
            partial(ops.compare_versions, cases, before, mixed, token_limit=10),
            note=f"参数 {field} 不满足对照条件时，应拒绝生成报告",
            seconds=1,
        )


def test_case_alignment(ops: ModuleType) -> None:
    """回放与非空评测集按用例 ID 对齐，拒绝漏题、额外题和重复题"""
    cases, before, after = make_pair(ops)
    for evaluation_cases, old, new in (
        ([], replace(before, results=()), replace(after, results=())),
        ([*cases, cases[0]], before, after),
        (cases, replace(before, results=before.results[1:]), after),
        (cases, before, replace(after, results=(*after.results, after.results[0]))),
        (
            cases,
            before,
            replace(
                after, results=(*after.results[:-1], replace(after.results[-1], case_id="other"))
            ),
        ),
        (
            cases,
            before,
            replace(after, results=(*after.results, replace(after.results[-1], case_id="extra"))),
        ),
    ):
        assert_raises(
            ValueError,
            partial(ops.compare_versions, evaluation_cases, old, new, token_limit=10),
            note="评测集必须非空；两个版本的回放都必须覆盖同一组用例且每题恰好一次",
            seconds=1,
        )
    report = call_within(
        lambda: ops.compare_versions(cases, before, after, token_limit=10), seconds=1
    )
    assert_equal(
        "用例的输出顺序与评测集一致，回放输入可乱序",
        expected=[case.case_id for case in cases],
        actual=[row.case_id for row in report.rows],
    )


def test_regression_report(ops: ModuleType) -> None:
    """回归报告逐题核对答案和出处，并汇总每版的通过数"""
    cases, before, after = make_pair(ops)
    report = call_within(
        lambda: ops.compare_versions(cases, before, after, token_limit=10), seconds=1
    )
    assert_equal(
        "按同一个用例对比答案和出处，识别不同方向的变化",
        expected=[
            ("need-answer", False, True, "improved"),
            ("need-refusal", True, False, "regressed"),
            ("same-ok", True, True, "stable_pass"),
            ("same-fail", False, False, "stable_fail"),
        ],
        actual=[
            (row.case_id, row.before.passed, row.after.passed, row.outcome) for row in report.rows
        ],
    )
    assert_equal(
        "报告记录双方通过数与本次对照条件",
        expected=(2, 2, "prompt-a", "prompt-b", "docs-v3", "bench-q5", "local", "settings-3"),
        actual=(
            report.before.passed,
            report.after.passed,
            report.before_version,
            report.after_version,
            report.corpus_version,
            report.dataset_version,
            report.model,
            report.settings_version,
        ),
    )
    corrected_answer = next(case.expected for case in cases if case.case_id == "same-fail")
    improved_candidate = replace(
        after,
        results=tuple(
            replace(result, answer=corrected_answer) if result.case_id == "same-fail" else result
            for result in after.results
        ),
    )
    improved = call_within(
        lambda: ops.compare_versions(cases, before, improved_candidate, token_limit=10), seconds=1
    )
    row_passed_counts = (
        sum(row.before.passed for row in improved.rows),
        sum(row.after.passed for row in improved.rows),
    )
    assert_equal(
        "修正候选版的一道题后，基准版仍通过 2 道，候选版通过 3 道",
        expected=(2, 3),
        actual=row_passed_counts,
    )
    assert_equal(
        "各版汇总的通过数应与同版的逐题通过数一致",
        expected=row_passed_counts,
        actual=(improved.before.passed, improved.after.passed),
    )


def test_budget(ops: ModuleType) -> None:
    """用量按输入加输出计算，缺报保留未知，等于上限仍在预算内"""
    cases, before, after = make_pair(ops)
    known = call_within(
        lambda: ops.compare_versions(cases, before, after, token_limit=10), seconds=1
    )
    known_rows = {row.case_id: row for row in known.rows}
    assert_equal(
        "先按评测集生成逐题结果，再核对 need-answer 的单题预算",
        expected={case.case_id for case in cases},
        actual=set(known_rows),
    )
    need_answer = known_rows["need-answer"]
    assert_equal(
        "有完整用量时，报告总量与超限数，同时保留用于复算的每题状态",
        expected=(10, 36, 39, 1, 1, 0, 0, (11, "exceeded"), (10, "within")),
        actual=(
            known.token_limit,
            known.before.tokens,
            known.after.tokens,
            known.before.exceeded,
            known.after.exceeded,
            known.before.unknown,
            known.after.unknown,
            (need_answer.before.tokens, need_answer.before.budget),
            (need_answer.after.tokens, need_answer.after.budget),
        ),
    )

    changed = tuple(
        replace(result, input_tokens=None)
        if result.case_id == "need-answer"
        else replace(result, output_tokens=None)
        if result.case_id == "same-ok"
        else replace(result, input_tokens=0, output_tokens=0)
        if result.case_id == "same-fail"
        else result
        for result in after.results
    )
    partial = replace(after, results=changed)
    report = call_within(
        lambda: ops.compare_versions(cases, before, partial, token_limit=10), seconds=1
    )
    assert_equal(
        "缺报的题和整批总量记为未知，已知的超限仍计数，真实的 0 仍参与预算比较",
        expected=(
            None,
            2,
            1,
            {
                "need-answer": (None, "unknown"),
                "need-refusal": (13, "exceeded"),
                "same-ok": (None, "unknown"),
                "same-fail": (0, "within"),
            },
        ),
        actual=(
            report.after.tokens,
            report.after.unknown,
            report.after.exceeded,
            {row.case_id: (row.after.tokens, row.after.budget) for row in report.rows},
        ),
    )
    assert_raises(
        ValueError,
        lambda: ops.compare_versions(cases, before, after, token_limit=-1),
        note="单题 token 上限不能为负数",
        seconds=1,
    )

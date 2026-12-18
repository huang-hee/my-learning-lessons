from types import ModuleType

from lesson_kit import assert_equal, call_within


def test_fixed_cases(evaluation: ModuleType) -> None:
    """评测逐题记录文档、版本和章节并分别汇总摘录、引用和拒答"""
    report = call_within(
        lambda: evaluation.evaluate(evaluation.CASES, evaluation.retrieve_sample), seconds=2
    )
    rows = report["rows"]
    assert_equal("为固定样本的每个用例写入一条逐题记录", expected=7, actual=len(rows))
    assert_equal(
        "四个正例和三个应拒答例进入各自的分母",
        expected=[(4, 4), (4, 4), (4, 4), (3, 3)],
        actual=[
            (report[name]["hits"], report[name]["total"])
            for name in ("recall", "quote_match", "citation_valid", "correct_refusal")
        ],
    )
    assert_equal(
        "第一题只认现行版的住宿章节，而非只认文档 ID",
        expected=(("expense-policy", 2, "住宿标准（TRAVEL-07）"), True),
        actual=(next(iter(rows[0]["retrieved"]), None), rows[0]["recall"]),
    )


def test_eval_separates_failures(evaluation: ModuleType, answers: ModuleType) -> None:
    """召回正确时仍能单独判出错误回答和伪造偏移，空分母留空"""

    def wrong_answer(question: str, chunks: list[object]) -> object:
        result = answers.answer_question(question, chunks)
        result["answer"] = "住宿无上限。"
        return result

    report = call_within(
        lambda: evaluation.evaluate(
            evaluation.CASES[:1], evaluation.retrieve_sample, wrong_answer, k=1
        ),
        seconds=2,
    )
    rows = report["rows"]
    assert_equal("为单个正例写入一条逐题记录", expected=1, actual=len(rows))
    assert_equal(
        "召回证据正确，回答与引用原文不一致。没有应拒答案例时比例留空",
        expected=(True, False, False, {"hits": 0, "total": 0, "rate": None}),
        actual=(
            rows[0]["recall"],
            rows[0]["quote_match"],
            rows[0]["citation_valid"],
            report["correct_refusal"],
        ),
    )

    def wrong_offset(question: str, chunks: list[object]) -> object:
        result = answers.answer_question(question, chunks)
        result["citations"][0]["start"] += 1
        return result

    report = call_within(
        lambda: evaluation.evaluate(
            evaluation.CASES[:1], evaluation.retrieve_sample, wrong_offset, k=1
        ),
        seconds=2,
    )
    assert_equal(
        "只移动引用起点时，召回和摘录仍通过。检查引用是否保留候选的原文偏移",
        expected=[(True, True, False)],
        actual=[
            (row["recall"], row["quote_match"], row["citation_valid"]) for row in report["rows"]
        ],
    )

    def wrong_but_real_citation(question: str, chunks: list[object]) -> object:
        result = answers.answer_question(question, chunks)
        result["citations"] = [answers.cite(chunks[1])]
        return result

    valid_chunks = evaluation.retrieve_sample(evaluation.CASES[0])
    unrelated_chunks = evaluation.retrieve_sample(evaluation.CASES[1])
    report = call_within(
        lambda: evaluation.evaluate(
            evaluation.CASES[:1],
            lambda _: [valid_chunks[0], unrelated_chunks[0]],
            wrong_but_real_citation,
            k=2,
        ),
        seconds=2,
    )
    assert_equal(
        "其他候选确实存在，但引用原文和返回的摘录不同",
        expected=(True, True, False),
        actual=(
            report["rows"][0]["recall"],
            report["rows"][0]["quote_match"],
            report["rows"][0]["citation_valid"],
        ),
    )

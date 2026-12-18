from functools import partial
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, call_within

LODGING = "住宿每晚最高报销 650 元。"
DEADLINE = "出差结束后 15 个自然日内提交报销。"


def fixture_data(policy: ModuleType) -> tuple[dict[tuple[str, str], Any], dict[str, Any]]:
    prefix = "📋 编号\r\n"
    lodging = prefix + LODGING + "\n复述：" + LODGING
    documents = {
        ("expenses", "r7"): policy.Document("差旅报销制度", lodging),
        ("reimbursement", "2027-02"): policy.Document("报销办法", DEADLINE),
    }
    hits = {
        "p-47": policy.Passage(
            "lodging", "expenses", "r7", "住宿标准", lodging.rindex(LODGING), len(lodging)
        ),
        "p-55": policy.Passage(
            "deadline", "reimbursement", "2027-02", "报销期限", 0, len(DEADLINE)
        ),
    }
    return documents, hits


def lodging_citation() -> dict[str, str | int]:
    return {
        "doc_id": "expenses",
        "title": "差旅报销制度",
        "version": "r7",
        "section": "住宿标准",
        "start": len("📋 编号\r\n" + LODGING + "\n复述："),
        "end": len("📋 编号\r\n" + LODGING + "\n复述：" + LODGING),
        "quote": LODGING,
    }


def check_refused(note: str, actual: object, reason: str = "no_evidence") -> None:
    assert_equal(
        note,
        expected={"status": "refused", "answer": None, "reason": reason, "citations": []},
        actual=actual,
    )


def test_exact_source(policy: ModuleType) -> None:
    """引用按指定版本和原文区间给出标题、章节和原句"""
    documents, hits = fixture_data(policy)
    documents[("expenses", "r8")] = policy.Document("新制度", "新版")
    found = call_within(lambda: policy.read_citation(documents, hits["p-47"]), seconds=1)
    assert_equal(
        "读取 r7 原文指定的第二次出现处，保留检索段的章节和原文偏移",
        expected=lodging_citation(),
        actual=found,
    )

    text = "  票据齐全。\n"
    documents = {("receipt", "v1"): policy.Document("凭证管理", text)}
    passage = policy.Passage("receipt", "receipt", "v1", "票据", 0, len(text))
    found = call_within(lambda: policy.read_citation(documents, passage), seconds=1)
    assert_equal(
        "有效区间的原句带空格和换行时应原样返回",
        expected={
            "doc_id": "receipt",
            "title": "凭证管理",
            "version": "v1",
            "section": "票据",
            "start": 0,
            "end": len(text),
            "quote": text,
        },
        actual=found,
    )


def test_missing_source(policy: ModuleType) -> None:
    """编号不存在或版本找不到时取不到引用"""
    documents, _ = fixture_data(policy)
    for doc_id, version in [("unknown", "r7"), ("expenses", "r6")]:
        passage = policy.Passage("lodging", doc_id, version, "住宿标准", 0, 1)
        found = call_within(partial(policy.read_citation, documents, passage), seconds=1)
        assert_equal(
            f"{doc_id} 的 {version} 版缺失，应停止构造引用",
            expected=None,
            actual=found,
        )


def test_invalid_offsets(policy: ModuleType) -> None:
    """拒绝空白或越界的原文区间"""
    text = "\n\t凭据"
    documents = {("doc", "v1"): policy.Document("报销办法", text)}
    for start, end in [(-2, len(text)), (2, 2), (3, 2), (2, len(text) + 1), (0, 2)]:
        passage = policy.Passage("receipt", "doc", "v1", "附件", start, end)
        found = call_within(partial(policy.read_citation, documents, passage), seconds=1)
        assert_equal(
            f"区间 [{start}, {end}) 越界、为空或只含空白时，应在返回引用前拦下",
            expected=None,
            actual=found,
        )


def test_answer_in_requested_order(policy: ModuleType) -> None:
    """逐条按问题指定顺序返回原句和对应引用"""
    documents, hits = fixture_data(policy)
    actual = call_within(
        lambda: policy.answer_question(
            ["deadline", "lodging"],
            documents,
            hits,
            [policy.Claim("lodging", "p-47", LODGING), policy.Claim("deadline", "p-55", DEADLINE)],
        ),
        seconds=1,
    )
    assert_equal(
        "先问期限再问住宿，回答和出处都应按这个顺序排列",
        expected={
            "status": "answered",
            "answer": DEADLINE + "\n" + LODGING,
            "reason": None,
            "citations": [
                {
                    "doc_id": "reimbursement",
                    "title": "报销办法",
                    "version": "2027-02",
                    "section": "报销期限",
                    "start": 0,
                    "end": len(DEADLINE),
                    "quote": DEADLINE,
                },
                lodging_citation(),
            ],
        },
        actual=actual,
    )


def test_only_this_requests_hits(policy: ModuleType) -> None:
    """逐条拒绝伪造的检索编号或张冠李戴的引用"""
    documents, hits = fixture_data(policy)
    cases = [
        ({"p-55": hits["p-55"]}, policy.Claim("lodging", "p-47", LODGING)),
        (hits, policy.Claim("lodging", "forged-hit", LODGING)),
        (hits, policy.Claim("lodging", "p-55", DEADLINE)),
    ]
    for offered, claim in cases:
        check_refused(
            "此编号未出现在本次检索，或来源段的主题与这条主张不符",
            call_within(
                partial(policy.answer_question, ["lodging"], documents, offered, [claim]),
                seconds=1,
            ),
        )
    invalid = policy.Passage(
        "lodging", "expenses", "r7", "住宿标准", 0, len(documents[("expenses", "r7")].text) + 1
    )
    check_refused(
        "草稿指定的段在本次检索中，但区间越界；即使有同主题的有效段也要整份拒答",
        call_within(
            lambda: policy.answer_question(
                ["deadline", "lodging"],
                documents,
                {**hits, "bad-offset": invalid},
                [
                    policy.Claim("deadline", "p-55", DEADLINE),
                    policy.Claim("lodging", "bad-offset", LODGING),
                ],
            ),
            seconds=1,
        ),
    )
    valid = call_within(
        lambda: policy.answer_question(
            ["lodging"], documents, hits, [policy.Claim("lodging", "p-47", LODGING)]
        ),
        seconds=1,
    )
    assert_equal("换回本次检索的住宿证据后可回答", expected="answered", actual=valid["status"])


def test_complete_or_refuse(policy: ModuleType) -> None:
    """主张缺失、重复或额外出现时拒答且不返回部分内容"""
    documents, hits = fixture_data(policy)
    lodging = policy.Claim("lodging", "p-47", LODGING)
    deadline = policy.Claim("deadline", "p-55", DEADLINE)
    cases = [
        ([], hits, []),
        (["lodging"], {}, [lodging]),
        (["lodging", "deadline"], hits, [lodging]),
        (["lodging", "deadline"], hits, [lodging, lodging]),
        (["lodging"], hits, [lodging, deadline]),
        (["lodging", "lodging"], hits, [lodging, lodging]),
    ]
    for keys, offered, claims in cases:
        check_refused(
            f"主题 {keys} 与草稿没有一一对应的可用证据",
            call_within(
                partial(policy.answer_question, keys, documents, offered, claims),
                seconds=1,
            ),
        )


def test_full_quote(policy: ModuleType) -> None:
    """原句被改数字、截短或追加内容时拒答"""
    documents, hits = fixture_data(policy)
    for text in [
        LODGING.replace("650", "860"),
        LODGING[:-1],
        LODGING + "无需发票。",
        LODGING + " ",
    ]:
        check_refused(
            f"草稿 {text!r} 与完整的检索原句不同",
            call_within(
                partial(
                    policy.answer_question,
                    ["lodging"],
                    documents,
                    hits,
                    [policy.Claim("lodging", "p-47", text)],
                ),
                seconds=1,
            ),
        )
    valid = call_within(
        lambda: policy.answer_question(
            ["lodging"], documents, hits, [policy.Claim("lodging", "p-47", LODGING)]
        ),
        seconds=1,
    )
    assert_equal("完整原句应原样交给调用方", expected=LODGING, actual=valid["answer"])


def test_ambiguity_uses_all_valid_hits(policy: ModuleType) -> None:
    """同一主题有不同有效原句时拒答，相同原句可回答"""
    documents, hits = fixture_data(policy)
    other = "住宿每晚最高报销 500 元。"
    documents[("expenses", "r5")] = policy.Document("旧制度", other)
    documents[("copy", "1")] = policy.Document("制度备份", LODGING)

    hits["bad-offset"] = policy.Passage("lodging", "expenses", "r5", "住宿标准", 0, 999)
    hits["copy"] = policy.Passage("lodging", "copy", "1", "住宿标准", 0, len(LODGING))
    claims = [policy.Claim("lodging", "p-47", LODGING)]
    unique = call_within(
        lambda: policy.answer_question(["lodging"], documents, hits, claims), seconds=1
    )
    assert_equal(
        "相同原句可回答，引用应保留草稿选中的出处，其他主题和无效区间不影响回答",
        expected={
            "status": "answered",
            "answer": LODGING,
            "reason": None,
            "citations": [lodging_citation()],
        },
        actual=unique,
    )

    conflicting_hit = policy.Passage("lodging", "expenses", "r5", "住宿标准", 0, len(other))
    for offered in [{"r5": conflicting_hit, **hits}, {**hits, "r5": conflicting_hit}]:
        check_refused(
            "同一主题有两条可定位的不同原句，应请调用方先确认适用条件",
            call_within(
                partial(policy.answer_question, ["lodging"], documents, offered, claims),
                seconds=1,
            ),
            "ambiguous",
        )
    check_refused(
        "即使同一主题有冲突候选，也要先核对草稿；草稿不符时返回 no_evidence",
        call_within(
            partial(
                policy.answer_question,
                ["lodging"],
                documents,
                {**hits, "r5": conflicting_hit},
                [policy.Claim("lodging", "p-47", other)],
            ),
            seconds=1,
        ),
    )

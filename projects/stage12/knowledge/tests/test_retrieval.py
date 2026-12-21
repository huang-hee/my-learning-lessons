import unittest
from collections.abc import Sequence

from models import Chunk
from retrieval import retrieve, retrieve_with_diagnostics


def chunk(
    text: str,
    *,
    source_id: str = "policy",
    start: int = 0,
    version: int = 1,
    title: str = "内部手册",
) -> Chunk:
    return Chunk(
        source_id=source_id,
        title=title,
        version=version,
        chunk_id=f"{source_id}-{version}-{start}",
        start=start,
        end=start + len(text),
        text=text,
    )


class RetrievalTests(unittest.TestCase):
    def assert_refused(self, question: str, chunks: Sequence[Chunk]) -> None:
        result = retrieve(question, chunks)
        self.assertEqual(result["status"], "refused")
        self.assertEqual(result["citations"], [])
        self.assertIn("无法回答", result["answer"])

    def test_synonyms_rank_the_right_clause_above_nearby_fees(self) -> None:
        question = "上海住店一晚最多能报多少钱？"
        target = chunk("上海住宿每晚上限 650 元。", source_id="a")
        near_matches = [
            chunk("上海餐费补贴每日限额 100 元。", source_id="b"),
            chunk("北京住宿每晚上限 700 元。", source_id="c"),
            chunk("上海住宿每日限额 720 元。", source_id="d"),
        ]

        outcome = retrieve_with_diagnostics(question, [*near_matches, target, target])

        self.assertEqual(outcome.scanned_chunks, 4)
        self.assertEqual(outcome.ranked[0].chunk, target)
        self.assertTrue(outcome.ranked[0].has_evidence)
        self.assertEqual(outcome.result["answer"], "上海住宿每晚上限 650 元。")
        self.assertEqual(outcome.result, retrieve(question, [target, *near_matches]))

    def test_citation_maps_to_the_original_unicode_code_points(self) -> None:
        prefix = "出行须知 🧳\n\n"
        text = "🧾 请留存材料。\n 第 ４．２ 条　上海住宿每晚上限 ６５０ 元。超出部分须补充说明。"
        original = prefix + text
        result = retrieve("上海住宿每晚上限是多少？", [chunk(text, start=len(prefix), version=2)])

        quote = "上海住宿每晚上限 ６５０ 元。"
        self.assertEqual(
            result,
            {
                "status": "answered",
                "answer": quote,
                "citations": [
                    {
                        "sourceId": "policy",
                        "title": "内部手册",
                        "version": 2,
                        "chunkId": f"policy-2-{len(prefix)}",
                        "start": original.index(quote),
                        "end": original.index(quote) + len(quote),
                        "quote": quote,
                    }
                ],
            },
        )
        citation = result["citations"][0]
        self.assertEqual(quote, original[citation["start"] : citation["end"]])

    def test_refuses_to_infer_city_fee_and_frequency_from_nearby_text(self) -> None:
        chunks = [
            chunk("上海住宿每晚上限 650 元。深圳住宿凭发票报销。"),
            chunk("广州租车每日限额 500 元。深圳餐费补贴每日限额 100 元。", source_id="b"),
        ]
        for question in (
            "深圳租车每天限额是多少？",
            "深圳住宿每晚上限是多少？",
            "上海餐补每晚上限是多少？",
            "上海住宿每天限额是多少？",
        ):
            with self.subTest(question=question):
                self.assert_refused(question, chunks)

    def test_requires_fact_in_the_same_clause(self) -> None:
        self.assert_refused(
            "上海住宿每晚上限是多少？",
            [chunk("上海住宿每晚上限待定，北京住宿每晚上限 700 元。")],
        )
        self.assert_refused(
            "上海住宿每晚上限是多少？",
            [chunk("第 4.2 条 上海住宿每晚上限。")],
        )
        self.assert_refused(
            "上海住宿每晚上限是多少？",
            [chunk("上海住宿每晚上限于 2024 年试行。")],
        )
        self.assert_refused(
            "上海住宿每晚上限是多少？",
            [chunk("非上海住宿每晚上限 400 元。")],
        )
        self.assert_refused(
            "视频会议终端的保修期是多少？",
            [chunk("视频会议终端保修期按第 10 条执行。")],
        )

    def test_two_distinct_amounts_for_the_same_question_cause_refusal(self) -> None:
        chunks = [
            chunk("上海住宿每晚上限 650 元。", source_id="a"),
            chunk("上海住宿每晚上限 700 元。", source_id="b"),
        ]
        outcome = retrieve_with_diagnostics("上海住宿每晚上限是多少？", chunks, limit=1)
        self.assertTrue(outcome.ranked[0].has_evidence)
        self.assertEqual(outcome.result["status"], "refused")
        self.assertEqual(outcome.result["citations"], [])

    def test_refuses_price_differences_and_non_current_caps(self) -> None:
        question = "上海住宿每晚上限是多少？"
        for text in (
            "上海住宿每晚上限较去年提高 50 元。",
            "上海住宿每晚上限拟调整为 700 元，尚未生效。",
            "上海住宿每晚上限 700 元，尚未生效。",
            "上海住宿每晚上限为 650 元；本条已废止。",
            "上海住宿每晚上限为 650 元。该标准已过期。",
            "上海住宿每晚上限为 650 元。已于 2025 年 1 月废止。",
            "上海住宿每晚上限为 650 元。该标准已被新办法替代。",
            "上海住宿每晚上限为 650 元。以上金额仅供讨论，正式标准另行通知。",
            "上海住宿每晚上限为 650 元，仅供讨论。",
            "上海住宿每晚上限 650 元，但实际并不采用。",
        ):
            with self.subTest(text=text):
                self.assert_refused(question, [chunk(text)])

    def test_returns_an_effective_amount_with_its_sentence_context(self) -> None:
        text = "上海住宿每晚上限维持为人民币 650 元，报销须保留凭证。"
        self.assertEqual(retrieve("上海住宿每晚上限是多少？", [chunk(text)])["answer"], text)

        text = "上海住宿每晚上限调整为 700 元，比原标准高出 50 元。"
        self.assertEqual(retrieve("上海住宿每晚上限是多少？", [chunk(text)])["answer"], text)

        text = "上海住宿每晚上限调整为 700 元，旧标准已被本办法替代。"
        self.assertEqual(retrieve("上海住宿每晚上限是多少？", [chunk(text)])["answer"], text)

    def test_title_status_blocks_a_body_that_looks_current(self) -> None:
        question = "上海住宿每晚上限是多少？"
        text = "上海住宿每晚上限为 700 元。"
        for title in (
            "差旅管理办法（征求意见稿）",
            "差旅管理办法（已废止）",
            "差旅管理办法（失效）",
        ):
            with self.subTest(title=title):
                outcome = retrieve_with_diagnostics(question, [chunk(text, title=title)])
                self.assertFalse(outcome.ranked[0].has_evidence)
                self.assertEqual(outcome.result["status"], "refused")
                self.assertEqual(outcome.result["citations"], [])

        draft = chunk(text, source_id="a", title="差旅管理办法（征求意见稿）")
        live = chunk("上海住宿每晚上限为 650 元。", source_id="b", title="草案评审差旅说明")
        self.assertEqual(retrieve(question, [draft, live])["answer"], live.text)

    def test_adjacent_paragraph_can_invalidate_the_preceding_clause(self) -> None:
        question = "上海住宿每晚上限是多少？"
        previous = chunk("上海住宿每晚上限为 700 元。")
        for text in ("该条尚未生效。", "上述标准已被新办法替代。", "该金额仅供讨论。"):
            with self.subTest(text=text):
                notice = chunk(text, start=previous.end + 2)
                self.assert_refused(question, [notice, previous])

    def test_adjacent_notice_is_limited_to_its_own_source_version_and_clause(self) -> None:
        question = "上海住宿每晚上限是多少？"
        previous = chunk("上海住宿每晚上限为 700 元。")
        start = previous.end + 2
        notices = (
            chunk("该条尚未生效。", start=start, source_id="other"),
            chunk("该条尚未生效。", start=start, version=2),
            chunk("第 4.3 条 本条尚未生效。", start=start),
            chunk("北京住宿新标准尚未生效。", start=start),
            chunk("北京住宿拟调金额仅供讨论。", start=start),
            chunk("已废止旧差旅审批流程。", start=start),
        )
        for notice in notices:
            with self.subTest(notice=notice):
                self.assertEqual(retrieve(question, [previous, notice])["answer"], previous.text)

        earlier = chunk(previous.text + "北京住宿每晚上限为 750 元。")
        later = chunk("该条尚未生效。", start=earlier.end + 2)
        self.assertEqual(retrieve(question, [earlier, later])["answer"], previous.text)
        self.assert_refused("北京住宿每晚上限是多少？", [earlier, later])

    def test_returned_answer_uses_evidence_even_if_diagnostic_limit_is_zero(self) -> None:
        target = chunk("访客证最多可以借用 2 天。")
        outcome = retrieve_with_diagnostics("访客证最多可以借用多久？", [target], limit=0)
        self.assertEqual(outcome.ranked, [])
        self.assertEqual(outcome.result["answer"], target.text)

    def test_can_answer_new_subjects_and_fact_types(self) -> None:
        cases = (
            ("视频会议终端的保修期是多少？", "视频会议终端保修期为 24 个月。"),
            ("展厅每周几休馆？", "展厅每周一休馆。"),
            ("展厅是否允许携带宠物？", "展厅禁止携带宠物。"),
            ("月度备份如何核对？", "月度备份核对须比较文件清单和归档明细。"),
        )
        for question, text in cases:
            with self.subTest(question=question):
                self.assertEqual(retrieve(question, [chunk(text)])["answer"], text)

    def test_ranking_ties_and_duplicate_spans_are_deterministic(self) -> None:
        text = "访客证最多可以借用 2 天。"
        a = chunk(text, source_id="a")
        b = chunk(text, source_id="b")
        question = "访客证最多可以借用多久？"
        outcome = retrieve_with_diagnostics(question, [b, a, a])
        self.assertEqual(outcome.scanned_chunks, 2)
        self.assertEqual([hit.chunk.source_id for hit in outcome.ranked], ["a", "b"])
        self.assertEqual(outcome.result["citations"][0]["sourceId"], "a")

    def test_refuses_an_empty_corpus_and_oversized_evidence(self) -> None:
        question = "上海住宿每晚上限是多少？"
        self.assert_refused(question, [])
        self.assert_refused(question, [chunk("上海住宿每晚上限 650 元" + "字" * 170 + "。")])

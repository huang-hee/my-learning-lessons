"""用实际摄取与搜索结果检查评测门禁及故障信号。"""

import json
import subprocess
import sys
import unittest
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from evaluate import FIXTURES, JsonObject, evaluate
from models import Scope, SearchResult
from retrieval import RetrievalOutcome
from store import KnowledgeStore

DATASET = FIXTURES / "dataset.json"
BASELINE = FIXTURES / "baseline.json"
SCRIPT = FIXTURES.parent / "evaluate.py"
SHANGHAI = "上海住宿每晚上限是多少？"


def run_cli(*arguments: str, cwd: Path) -> tuple[int, JsonObject]:
    process = subprocess.run(
        [sys.executable, str(SCRIPT), *arguments],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )
    return process.returncode, json.loads(process.stdout)


def evaluate_search_fault(
    question: str, mutate: Callable[[SearchResult, RetrievalOutcome], None]
) -> JsonObject:
    real_search = KnowledgeStore.search_with_diagnostics

    def search(
        store: KnowledgeStore, scope: Scope, requested: str
    ) -> tuple[SearchResult, RetrievalOutcome]:
        result, diagnostics = real_search(store, scope, requested)
        if scope.workspace_id == "operations" and requested == question:
            mutate(result, diagnostics)
        return result, diagnostics

    with patch.object(KnowledgeStore, "search_with_diagnostics", search):
        return evaluate(DATASET, BASELINE)


class EvaluationTests(unittest.TestCase):
    def test_cli_passes_default_gate_and_reports_every_case(self) -> None:
        with TemporaryDirectory() as temporary:
            code, result = run_cli(cwd=Path(temporary))
        self.assertEqual(code, 0)
        self.assertEqual(result["status"], "passed")
        self.assertEqual(
            result["metrics"],
            {
                "caseCount": 10,
                "hitAt2": {"numerator": 4, "denominator": 4, "value": 1.0},
                "correctRefusalRate": {"numerator": 6, "denominator": 6, "value": 1.0},
                "falseRefusalRate": {"numerator": 0, "denominator": 4, "value": 0.0},
                "totalCostMicros": 427,
            },
        )
        expected = json.loads(BASELINE.read_text(encoding="utf-8"))["cases"]
        self.assertEqual({row["id"]: row["status"] for row in result["cases"]}, expected)

    def test_cli_reports_cost_regression(self) -> None:
        code, result = run_cli("--budget-micros", "0", cwd=SCRIPT.parent)
        self.assertEqual(code, 1)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["metrics"]["caseCount"], 10)
        self.assertEqual(
            [name for name, passed in result["checks"].items() if not passed], ["costBudget"]
        )

    def test_cli_rejects_missing_baseline_and_unaccounted_cases(self) -> None:
        dataset = json.loads(DATASET.read_text(encoding="utf-8"))
        with TemporaryDirectory() as temporary:
            directory = Path(temporary)
            code, result = run_cli("--baseline", "absent.json", cwd=directory)
            self.assertEqual((code, result["status"]), (2, "error"))

            dataset["cases"].pop()
            path = directory / "short.json"
            path.write_text(json.dumps(dataset), encoding="utf-8")
            code, result = run_cli("--dataset", str(path), cwd=directory)
            self.assertEqual((code, result["status"]), (2, "error"))
            self.assertIn("样本 ID", result["error"])

    def test_removing_ranked_coverage_does_not_drop_query_from_denominator(self) -> None:
        def mutate(_result: SearchResult, diagnostics: RetrievalOutcome) -> None:
            diagnostics.ranked.pop(0)

        report = evaluate_search_fault(SHANGHAI, mutate)
        self.assertFalse(report["checks"]["hitAt2"])
        self.assertEqual(
            report["metrics"]["hitAt2"], {"numerator": 3, "denominator": 4, "value": 0.75}
        )
        self.assertEqual(report["metrics"]["caseCount"], 10)

    def test_detects_wrong_version_range_and_fabricated_quote(self) -> None:
        def stale(result: SearchResult, _diagnostics: RetrievalOutcome) -> None:
            result["citations"][0]["version"] = 1

        def offset(result: SearchResult, _diagnostics: RetrievalOutcome) -> None:
            result["citations"][0]["start"] += 1

        def forged(result: SearchResult, _diagnostics: RetrievalOutcome) -> None:
            result["citations"][0]["quote"] = "上海住宿每晚上限 100 元。"

        for mutate in (stale, offset, forged):
            with self.subTest(mutate=mutate.__name__):
                report = evaluate_search_fault(SHANGHAI, mutate)
                self.assertTrue(report["checks"]["hitAt2"])
                self.assertFalse(report["checks"]["responseIntegrity"])
                self.assertIn("区间与原文不一致", report["cases"][0]["violations"][0])

    def test_original_quote_can_still_fail_when_it_does_not_answer(self) -> None:
        def mutate(result: SearchResult, diagnostics: RetrievalOutcome) -> None:
            chunk = diagnostics.ranked[1].chunk
            result["citations"] = [
                {
                    "sourceId": chunk.source_id,
                    "title": chunk.title,
                    "version": chunk.version,
                    "chunkId": chunk.chunk_id,
                    "start": chunk.start,
                    "end": chunk.end,
                    "quote": chunk.text,
                }
            ]
            result["answer"] = chunk.text

        report = evaluate_search_fault(SHANGHAI, mutate)
        self.assertTrue(report["checks"]["hitAt2"])
        self.assertFalse(report["checks"]["responseIntegrity"])
        self.assertIn("引用未覆盖金标证据", report["cases"][0]["violations"])

    def test_counts_wrong_refusal_and_wrong_answer_independently(self) -> None:
        def refuse(result: SearchResult, _diagnostics: RetrievalOutcome) -> None:
            result["status"] = "refused"
            result["answer"] = "资料不足。"
            result["answerId"] = None
            result["citations"] = []

        def answer(result: SearchResult, _diagnostics: RetrievalOutcome) -> None:
            result["status"] = "answered"

        false_refusal = evaluate_search_fault(SHANGHAI, refuse)
        bad_answer = evaluate_search_fault("深圳租车每天限额是多少？", answer)
        self.assertEqual(false_refusal["metrics"]["falseRefusalRate"]["value"], 0.25)
        self.assertFalse(false_refusal["checks"]["falseRefusalRate"])
        self.assertTrue(false_refusal["checks"]["correctRefusalRate"])
        self.assertEqual(bad_answer["metrics"]["correctRefusalRate"]["value"], 5 / 6)
        self.assertFalse(bad_answer["checks"]["correctRefusalRate"])
        self.assertTrue(bad_answer["checks"]["falseRefusalRate"])

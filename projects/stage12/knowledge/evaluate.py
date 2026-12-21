"""把固定题集跑过知识服务的真实摄取与检索路径。"""

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Never, cast

from models import Chunk, Scope
from store import KnowledgeStore

FIXTURES = Path(__file__).resolve().parent / "eval"
SCAN_COST_MICROS = 5
type JsonObject = dict[str, Any]


class EvaluationError(ValueError):
    pass


class JsonArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> Never:
        raise EvaluationError(message)


@dataclass(frozen=True)
class Source:
    id: str
    scope: Scope
    title: str
    versions: tuple[str, ...]


@dataclass(frozen=True)
class Evidence:
    source_id: str
    version: int
    start: int
    end: int

    def covers(self, source_id: str, version: int, start: int, end: int) -> bool:
        return (
            source_id == self.source_id
            and version == self.version
            and start <= self.start < self.end <= end
        )


def require(condition: bool, message: str) -> None:
    if not condition:
        raise EvaluationError(message)


def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    require(len(result) == len(pairs), "JSON 对象含重复字段")
    return result


def read_object(path: Path) -> JsonObject:
    value = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object)
    require(isinstance(value, dict), f"{path} 顶层须为 JSON 对象")
    return cast(JsonObject, value)


def object_array(value: object, field: str) -> list[JsonObject]:
    if (
        not isinstance(value, list)
        or not value
        or not all(isinstance(item, dict) for item in value)
    ):
        raise EvaluationError(f"{field} 须为非空对象数组")
    return value


def nonblank(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def load_inputs(
    dataset_path: Path, baseline_path: Path
) -> tuple[dict[str, Source], list[JsonObject], JsonObject]:
    dataset = read_object(dataset_path)
    baseline = read_object(baseline_path)
    sources: dict[str, Source] = {}
    source_titles: set[tuple[str, str]] = set()
    for document in object_array(dataset.get("documents"), "documents"):
        require(
            all(nonblank(document.get(field)) for field in ("id", "workspaceId", "title")),
            "文档须提供 id、workspaceId、title",
        )
        source_id, workspace, title = document["id"], document["workspaceId"], document["title"]
        versions = document.get("versions")
        require(source_id not in sources, f"文档 ID 重复：{source_id}")
        require((workspace, title) not in source_titles, f"同一工作区内文档标题重复：{title}")
        if not isinstance(versions, list) or not versions or not all(map(nonblank, versions)):
            raise EvaluationError(f"{source_id} 的 versions 须为非空文本数组")
        source_titles.add((workspace, title))
        sources[source_id] = Source(
            source_id, Scope("eval", "runner", workspace), title, tuple(versions)
        )

    labels: dict[str, str] = {}
    cases = object_array(dataset.get("cases"), "cases")
    for case in cases:
        require(
            all(nonblank(case.get(field)) for field in ("id", "workspaceId", "question"))
            and "gold" in case,
            "题目须提供 id、workspaceId、question、gold",
        )
        case_id, gold = case["id"], case["gold"]
        require(case_id not in labels, f"题目 ID 重复：{case_id}")
        require(
            any(source.scope.workspace_id == case["workspaceId"] for source in sources.values()),
            f"{case_id} 的工作区没有导入文档",
        )
        validate_gold(case, sources)
        labels[case_id] = "refused" if gold is None else "answered"

    require(labels == baseline.get("cases"), "数据集与基线的样本 ID 或预期状态不一致")
    require(set(labels.values()) == {"answered", "refused"}, "数据集须包含可答题和无依据题")
    for name in ("minHitAt2", "minCorrectRefusalRate", "maxFalseRefusalRate"):
        value = baseline.get(name)
        if (type(value) is not int and type(value) is not float) or not 0 <= value <= 1:
            raise EvaluationError(f"{name} 须在 0 到 1 之间")
    budget = baseline.get("maxTotalCostMicros")
    require(type(budget) is int and budget >= 0, "maxTotalCostMicros 须为非负整数")
    return sources, cases, baseline


def validate_gold(case: JsonObject, sources: dict[str, Source]) -> None:
    gold = case["gold"]
    if gold is None:
        return
    case_id = case["id"]
    require(isinstance(gold, dict) and nonblank(gold.get("documentId")), f"{case_id} 的 gold 无效")
    source = sources.get(gold["documentId"])
    if source is None or source.scope.workspace_id != case["workspaceId"]:
        raise EvaluationError(f"{case_id} 的金标来源不在题目工作区")
    version, quote = gold.get("version"), gold.get("quote")
    require(
        type(version) is int and version == len(source.versions), f"{case_id} 的金标须来自有效版本"
    )
    text = source.versions[version - 1]
    start = text.find(quote) if nonblank(quote) else -1
    require(
        start >= 0 and text.find(quote, start + 1) == -1, f"{case_id} 的金标须在原文中恰好出现一次"
    )


def ingest(store: KnowledgeStore, sources: dict[str, Source]) -> dict[str, str]:
    imported: dict[str, str] = {}
    for source in sources.values():
        for version, text in enumerate(source.versions, start=1):
            document = store.import_document(source.scope, source.title, text)
            source_id = document["sourceId"]
            previous_id = imported.setdefault(source.id, source_id)
            require(
                source_id == previous_id and document["activeVersion"] == version,
                f"{source.id} 的版本发布结果异常",
            )
            original = store.get_document(source.scope, source_id, version)
            require(
                original["text"] == text and original["title"] == source.title,
                f"{source.id} 的原文回读不一致",
            )
    return imported


def expected_evidence(
    case: JsonObject, sources: dict[str, Source], imported: dict[str, str]
) -> Evidence | None:
    gold = case["gold"]
    if gold is None:
        return None
    source_id, version, quote = gold["documentId"], gold["version"], gold["quote"]
    start = sources[source_id].versions[version - 1].index(quote)
    return Evidence(imported[source_id], version, start, start + len(quote))


def check_chunk(chunk: Chunk, active: dict[str, Source]) -> bool:
    source = active.get(chunk.source_id)
    if source is None or chunk.version != len(source.versions):
        return False
    text = source.versions[-1]
    return (
        chunk.title == source.title
        and 0 <= chunk.start < chunk.end <= len(text)
        and text[chunk.start : chunk.end] == chunk.text
    )


def check_citation(citation: object, chunks: dict[str, Chunk]) -> bool:
    if not isinstance(citation, dict) or not nonblank(citation.get("chunkId")):
        return False
    chunk = chunks.get(citation["chunkId"])
    start, end = citation.get("start"), citation.get("end")
    return (
        chunk is not None
        and citation.get("sourceId") == chunk.source_id
        and type(citation.get("version")) is int
        and citation["version"] == chunk.version
        and citation.get("title") == chunk.title
        and type(start) is int
        and type(end) is int
        and chunk.start <= start < end <= chunk.end
        and citation.get("quote") == chunk.text[start - chunk.start : end - chunk.start]
    )


def evaluate_case(
    store: KnowledgeStore,
    case: JsonObject,
    sources: dict[str, Source],
    imported: dict[str, str],
) -> JsonObject:
    scope = Scope("eval", "runner", case["workspaceId"])
    question = case["question"]
    gold = expected_evidence(case, sources, imported)
    active = {imported[source.id]: source for source in sources.values() if source.scope == scope}
    result, diagnostics = store.search_with_diagnostics(scope, question)
    ranked = [candidate.chunk for candidate in diagnostics.ranked]
    scanned = diagnostics.scanned_chunks
    require(type(scanned) is int and scanned >= len(ranked), f"{case['id']} 的扫描计数无效")
    valid_chunks = {chunk.chunk_id: chunk for chunk in ranked if check_chunk(chunk, active)}
    violations = []
    if len(valid_chunks) != len(ranked):
        violations.append("排名含重复、失效或与原文不一致的片段")
    top_two = ranked[:2]
    hit = gold is not None and any(
        valid_chunks.get(chunk.chunk_id) == chunk
        and gold.covers(chunk.source_id, chunk.version, chunk.start, chunk.end)
        for chunk in top_two
    )
    status, answer = result.get("status"), result.get("answer")
    answer_id, citations = result.get("answerId"), result.get("citations")
    if result.get("question") != question or not nonblank(answer):
        violations.append("响应的问句或答复文本无效")
    if status == "answered":
        if not nonblank(answer_id):
            violations.append("回答缺少 answerId")
        if (
            not isinstance(citations, list)
            or not citations
            or not all(check_citation(citation, valid_chunks) for citation in citations)
        ):
            violations.append("引用缺失或引用的来源、版本、区间与原文不一致")
        elif gold is not None:
            if not any(
                gold.covers(c["sourceId"], c["version"], c["start"], c["end"]) for c in citations
            ):
                violations.append("引用未覆盖金标证据")
            if (
                answer is None
                or answer not in [c["quote"] for c in citations]
                or case["gold"]["quote"] not in answer
            ):
                violations.append("答复与金标事实或引用原文不一致")
    elif status == "refused":
        if "answerId" not in result or answer_id is not None or citations != []:
            violations.append("拒答须返回 null answerId 和空引用")
    else:
        violations.append("响应状态无效")

    expected = "refused" if gold is None else "answered"
    return {
        "id": case["id"],
        "expectedStatus": expected,
        "status": status,
        "hitAt2": hit if gold is not None else None,
        "top2": [
            {"title": c.title, "version": c.version, "start": c.start, "end": c.end}
            for c in top_two
        ],
        "scannedChunks": scanned,
        "costMicros": len(question) + SCAN_COST_MICROS * scanned,
        "violations": violations,
    }


def rate(numerator: int, denominator: int) -> dict[str, int | float]:
    return {"numerator": numerator, "denominator": denominator, "value": numerator / denominator}


def evaluate(
    dataset_path: Path, baseline_path: Path, budget_micros: int | None = None
) -> JsonObject:
    sources, cases, baseline = load_inputs(dataset_path, baseline_path)
    budget = baseline["maxTotalCostMicros"]
    if budget_micros is not None:
        require(0 <= budget_micros <= budget, "--budget-micros 只能收紧基线总预算")
        budget = budget_micros
    with TemporaryDirectory(prefix="stage12-rag-eval-") as temporary:
        store = KnowledgeStore(Path(temporary) / "knowledge.sqlite3")
        imported = ingest(store, sources)
        rows = [evaluate_case(store, case, sources, imported) for case in cases]

    answerable = [row for row in rows if row["expectedStatus"] == "answered"]
    unanswerable = [row for row in rows if row["expectedStatus"] == "refused"]
    hit_rate = rate(sum(row["hitAt2"] for row in answerable), len(answerable))
    correct_refusal = rate(
        sum(row["status"] == "refused" for row in unanswerable), len(unanswerable)
    )
    false_refusal = rate(sum(row["status"] == "refused" for row in answerable), len(answerable))
    total_cost = sum(row["costMicros"] for row in rows)
    checks = {
        "hitAt2": hit_rate["value"] >= baseline["minHitAt2"],
        "correctRefusalRate": correct_refusal["value"] >= baseline["minCorrectRefusalRate"],
        "falseRefusalRate": false_refusal["value"] <= baseline["maxFalseRefusalRate"],
        "costBudget": total_cost <= budget,
        "responseIntegrity": not any(row["violations"] for row in rows),
    }
    return {
        "status": "passed" if all(checks.values()) else "failed",
        "metrics": {
            "caseCount": len(rows),
            "hitAt2": hit_rate,
            "correctRefusalRate": correct_refusal,
            "falseRefusalRate": false_refusal,
            "totalCostMicros": total_cost,
        },
        "limits": {
            "minHitAt2": baseline["minHitAt2"],
            "minCorrectRefusalRate": baseline["minCorrectRefusalRate"],
            "maxFalseRefusalRate": baseline["maxFalseRefusalRate"],
            "maxTotalCostMicros": budget,
        },
        "checks": checks,
        "cases": rows,
    }


def main() -> int:
    parser = JsonArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=FIXTURES / "dataset.json")
    parser.add_argument("--baseline", type=Path, default=FIXTURES / "baseline.json")
    parser.add_argument("--budget-micros", type=int, help="收紧整套题的微元预算")
    try:
        arguments = parser.parse_args()
        report = evaluate(arguments.dataset, arguments.baseline, arguments.budget_micros)
    except Exception as error:
        print(json.dumps({"status": "error", "error": str(error)}, ensure_ascii=False))
        return 2
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())

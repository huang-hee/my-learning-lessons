"""从仓库根目录运行 pnpm lesson demo 4.15，可加 --mine。"""

import argparse
import importlib
import json
import os
import sys
from collections.abc import Sequence
from pathlib import Path

LESSON_DIR = Path(__file__).resolve().parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution")


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="回放固定的差旅制度评测集")
    parser.add_argument("--json", action="store_true", help="输出逐题记录与汇总")
    args = parser.parse_args(argv)
    sys.path.insert(0, str(TARGET))
    evaluator = importlib.import_module("evaluation")
    fixtures = importlib.import_module("examples.fixtures")

    report = evaluator.build_report(fixtures.CASES, fixtures.REPLAY, fixtures.SOURCES, 2)
    if args.json:
        print(json.dumps({"dataset": fixtures.DATASET, **report}, ensure_ascii=False, indent=2))
        return

    print("第 1 幕　逐题结果（- 表示不计入该项）")
    for row in report["cases"]:
        scores = [
            row["recall"]["value"],
            row["citations_valid"],
            row["faithfulness"]["value"],
            row["refusal_correct"],
        ]
        recall, valid, faithfulness, refusal = ["-" if v is None else str(v) for v in scores]
        print(f"{row['id']}　召回 {recall}　引用 {valid}　忠实度 {faithfulness}　拒答 {refusal}")

    print("\n第 2 幕　汇总（分子/分母 = 比例）")
    labels = {
        "recall_at_k": "平均召回@2",
        "valid_citation_rate": "合格引用",
        "faithfulness": "人工忠实度",
        "refusal_accuracy": "应拒答命中",
        "answer_coverage": "应作答覆盖",
    }
    for key, title in labels.items():
        metric = report["summary"][key]
        print(f"{title}　{metric['numerator']:g}/{metric['denominator']} = {metric['value']}")

    empty = evaluator.build_report([], {}, {}, 2)
    print("\n第 3 幕　空评测集")
    print(json.dumps(empty["summary"]["recall_at_k"]))


if __name__ == "__main__":
    main()

"""读取固定标注和两份运行记录，输出回归报告。"""

import argparse
import json
import sys
from pathlib import Path

from evaluation import Case, Observation, evaluate


def read_rows(path: Path) -> list[dict[str, object]]:
    rows = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError(f"{path.name} 必须是 JSON 对象数组")
    return rows


def read_cases(path: Path) -> list[Case]:
    cases: list[Case] = []
    for row in read_rows(path):
        sample_id = row.get("id")
        question = row.get("question")
        if not isinstance(sample_id, str) or not sample_id.strip():
            raise ValueError(f"{path.name} 的样本 ID 必须是非空字符串")
        if not isinstance(question, str) or not question.strip():
            raise ValueError(f"{sample_id} 的问题必须是非空字符串")
        if "expected_chunk" not in row:
            raise ValueError(f"{sample_id} 缺少 expected_chunk")
        chunk = row["expected_chunk"]
        if chunk is not None and (not isinstance(chunk, str) or not chunk.strip()):
            raise ValueError(f"{sample_id} 的 expected_chunk 必须是非空字符串或 null")
        cases.append({"id": sample_id, "question": question, "expected_chunk": chunk})
    return cases


def read_run(path: Path) -> list[Observation]:
    observations: list[Observation] = []
    for row in read_rows(path):
        sample_id = row.get("id")
        retrieved = row.get("retrieved")
        status = row.get("status")
        cost = row.get("cost_micros")
        if not isinstance(sample_id, str) or not sample_id.strip():
            raise ValueError(f"{path.name} 的样本 ID 必须是非空字符串")
        if not isinstance(retrieved, list) or not all(
            isinstance(chunk, str) and chunk.strip() for chunk in retrieved
        ):
            raise ValueError(f"{sample_id} 的 retrieved 必须是段落 ID 数组")
        if status != "answered" and status != "refused":
            raise ValueError(f"{sample_id} 的 status 必须是 answered 或 refused")
        if type(cost) is not int or cost < 0:
            raise ValueError(f"{sample_id} 的 cost_micros 必须是非负整数")
        observations.append(
            {"id": sample_id, "retrieved": retrieved, "status": status, "cost_micros": cost}
        )
    return observations


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="比较固定评测集上的基线和候选运行")
    parser.add_argument("cases", type=Path, help="评测集 JSON 文件")
    parser.add_argument("baseline", type=Path, help="基线运行 JSON 文件")
    parser.add_argument("candidate", type=Path, help="候选运行 JSON 文件")
    return parser.parse_args(argv)


# region gate
def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        report = evaluate(read_cases(args.cases), read_run(args.baseline), read_run(args.candidate))
    except (OSError, ValueError) as error:
        print(f"输入错误：{error}", file=sys.stderr)
        return 2

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if report["regressions"] else 0


if __name__ == "__main__":
    sys.exit(main())
# endregion gate

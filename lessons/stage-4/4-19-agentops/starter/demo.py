"""从本地固定记录生成追踪、反馈归因和版本对照。"""

import argparse
import json
from dataclasses import asdict

from ops import attribute_feedback, build_trace, compare_versions
from recordings import BASELINE, CANDIDATE, CASES, FEEDBACK, RUNS


def format_tokens(tokens: int | None) -> str:
    return "未知" if tokens is None else f"{tokens} tokens"


def main() -> None:
    parser = argparse.ArgumentParser(description="生成固定差旅用例的回归报告")
    parser.add_argument("--json", action="store_true", help="只打印可保存的 JSON 回归报告")
    args = parser.parse_args()

    report = compare_versions(CASES, BASELINE, CANDIDATE, token_limit=100)
    if args.json:
        print(json.dumps(asdict(report), ensure_ascii=False, indent=2))
        return

    traces = [build_trace(run) for run in RUNS]
    print("第一幕：导出 trace")
    for trace in traces:
        spans = " / ".join(f"{span.name}={span.status}" for span in trace.spans)
        print(f"{trace.trace_id} · {trace.prompt_version} · {spans}")

    print("\n第二幕：用 trace_id 找反馈对应的请求")
    for feedback in FEEDBACK:
        item = attribute_feedback(traces, feedback)
        print(f"{item.trace_id} · {item.prompt_version or '无匹配版本'} · {item.reason}")

    print(f"\n第三幕：冻结回放 {report.before_version} → {report.after_version}")
    for row in report.rows:
        print(
            f"{row.case_id}: {row.outcome} · "
            f"{format_tokens(row.before.tokens)} → {format_tokens(row.after.tokens)}"
        )
    count = len(CASES)
    print(f"通过：{report.before.passed}/{count} → {report.after.passed}/{count}")
    print(f"总用量：{format_tokens(report.before.tokens)} → {format_tokens(report.after.tokens)}")
    print(
        f"单题超过 {report.token_limit} tokens："
        f"{report.before.exceeded} → {report.after.exceeded} 道"
    )
    print(f"用量缺报：{report.before.unknown} → {report.after.unknown} 道")


if __name__ == "__main__":
    main()

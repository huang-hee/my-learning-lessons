"""运行固定离线样本，观察报告和进程退出码。"""

import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent


def run_scene(title: str, candidate: Path) -> None:
    print(title)
    result = subprocess.run(
        [
            sys.executable,
            str(HERE / "gate.py"),
            str(HERE / "fixtures/cases.json"),
            str(HERE / "fixtures/baseline.json"),
            str(candidate),
        ],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=5,
    )
    if result.stdout:
        report = json.loads(result.stdout)
        metrics = report["candidate"]
        hit = metrics["hit_at_2"]
        refusal = metrics["correct_refusal"]
        false_refusal = metrics["false_refusal"]
        cost = metrics["cost"]["average_micros"]
        print(
            f"命中 {hit['hits']}/{hit['total']}，正确拒答 {refusal['hits']}/{refusal['total']}，"
            f"误拒答 {false_refusal['hits']}/{false_refusal['total']}，单题平均 {cost:g} 微元"
        )
        print(f"退化指标：{', '.join(report['regressions']) or '无'}")
    if result.stderr:
        print(result.stderr.strip())
    print(f"门禁退出码：{result.returncode}")


def main() -> None:
    baseline = HERE / "fixtures/baseline.json"
    regressed = HERE / "fixtures/regressed.json"
    run_scene("第 1 幕　基线与等价结果", baseline)
    run_scene("第 2 幕　候选版本退化", regressed)

    with TemporaryDirectory() as directory:
        incomplete = Path(directory) / "incomplete.json"
        rows = json.loads(baseline.read_text(encoding="utf-8"))
        incomplete.write_text(json.dumps(rows[:-1], ensure_ascii=False), encoding="utf-8")
        run_scene("第 3 幕　候选缺少一道应拒答题", incomplete)


if __name__ == "__main__":
    main()

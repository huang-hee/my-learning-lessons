"""分三幕阅读同一组教学样本。"""

from report import build_report
from sample import workbench_sample


def main() -> None:
    report = build_report(workbench_sample())
    print(f"教学样本：{report['source']}，30 天目标：{report['slo_30_day']}")
    print("第 1 幕　运行流重连")
    print(f"按序事件：{report['events']}，缺口：{report['missing_ranges']}")
    print("第 2 幕　回执审计与入口请求")
    for row in report["audit"]:
        print(f"{row['event_id']} {row['request_id']} {row['trace_id']} {row['action']}")
    sample = report["availability"]
    print(f"正确应答：{sample['correct']}/{sample['eligible']}，入口 P95：{report['p95_ms']} ms")
    print("第 3 幕　旅程单位成本")
    cost = report["cost"]
    print(f"总成本：{cost['total_micros']} 微元，完成：{cost['completed']}")
    print(f"每次完成：{cost['per_completion_micros']} 微元")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
import os
import sys
from pathlib import Path

kit_dir = Path(os.environ.get("DIAGRAM_KIT_DIR", Path.home() / ".agents/skills/diagram-kit"))
sys.path.insert(0, str(kit_dir / "scripts"))
from drawio_kit import Diagram


def main():
    diagram = Diagram(
        "企业智能运营工作台的三条业务旅程",
        "每条旅程从触发条件出发，约定工作台要给出的结果和状态。",
        scheme="macaron",
    )
    columns = [
        (200, "触发条件", "lav"),
        (480, "工作台要交付的结果", "peach"),
        (760, "示例状态", "mint"),
    ]
    for x, title, role in columns:
        diagram.chevron(x, 110, 248, 42, title, role=role)

    journeys = [
        (
            "知识问答", "知识运营人员",
            ("上传文档并发起问答", "检索相关知识"),
            ("返回带引用的回答", "用 sourceId 追溯来源"),
            ("completed", "回答已完成", "ok"),
        ),
        (
            "受控执行", "业务执行人员",
            ("提交执行计划", "计划会产生副作用"),
            ("生成待审批计划", "获批后由任务执行器完成"),
            ("needs_approval", "等待审批", "apricot"),
        ),
        (
            "企业事件", "系统管理员",
            ("接收企业系统事件", "外部系统推送"),
            ("写入审计并通知工作台", "保留失败和关联线索"),
            ("failed", "处理失败示例", "bad"),
        ),
    ]
    for index, (name, actor, trigger, result, state) in enumerate(journeys):
        y = 170 + 100 * index
        diagram.band(40, y, 990, 90, name, actor)
        start = diagram.box(columns[0][0], y + 15, 248, 60, *trigger, role="lav")
        outcome = diagram.box(columns[1][0], y + 15, 248, 60, *result, role="peach")
        status, detail, role = state
        sample = diagram.box(columns[2][0], y + 15, 248, 60, status, detail, role=role)
        diagram.edge(start, outcome, src="R", dst="L")
        diagram.edge(outcome, sample, src="R", dst="L")

    end = diagram.panel(40, 480, 990, "三条旅程共用的服务目标", ["可用性目标 99.9% · P95 延迟目标 800 ms"])
    diagram.footer(40, end + 12, "按行阅读。结果列描述交付目标，状态列展示用于验收的业务状态。")

    source = Path(__file__).with_suffix(".drawio")
    diagram.save(str(source))
    diagram.export(str(source), str(source.with_suffix(".png")), scale=diagram.scale_for(4000))


if __name__ == "__main__":
    main()

"""Node BFF 派发 Go 任务与回放事件。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=21, node_size=24, sub_size=21, edge_label_size=20)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "从已批准的计划到进度回放",
    "用 runId 串起计划、Go 任务和事件历史。",
    scheme="macaron",
)

request = diagram.box(40, 120, 440, 80, "工作台提交复核计划", "保存响应里的 runId", role="peach", shape="pill")
plan = diagram.box(40, 260, 440, 100, "Node BFF 保存计划与审批", "派发时携带 runId 和 traceId")
job = diagram.box(40, 430, 440, 115, "Go 执行并记录事件", "按 scope + runId 防重\n记录 jobId、executionId、attempt", role="key")
events = diagram.box(40, 625, 440, 90, "Node BFF 合并事件", "用固定偏移拼接连续 seq")
replay = diagram.box(
    40, 795, 440, 110, "工作台回放任务进度",
    "GET /v1/tasks/:runId/events?after=N\n只读取 seq 大于 N 的事件",
    role="peach", shape="pill",
)

diagram.edge(request, plan, src="B", dst="T")
diagram.edge(plan, job, "审批确认后派发", src="B", dst="T")
diagram.edge(job, events, "返回任务事件", src="B", dst="T", dashed=True)
diagram.edge(events, replay, "返回新增事件", src="B", dst="T", dashed=True)

diagram.line(40, 950, 78, 950, arrow="block")
diagram.text(88, 935, 142, 30, "提交与派发", size=20, color=diagram.t.muted)
diagram.line(265, 950, 303, 950, arrow="block", dashed=True)
diagram.text(313, 935, 167, 30, "读取已有事件", size=20, color=diagram.t.muted)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)

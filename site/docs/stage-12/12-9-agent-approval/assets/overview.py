"""工具审批与任务状态。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=18, node_size=23, sub_size=19, edge_label_size=17)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "工具审批如何影响运行状态",
    "批准和拒绝都会结束等待，运行随后继续。",
    scheme="macaron",
)

queued = diagram.box(115, 125, 350, 65, "queued", "任务已创建", shape="pill")
running = diagram.box(115, 245, 350, 65, "running", "开始执行")
waiting = diagram.box(115, 365, 350, 65, "waiting_approval", "暂停敏感工具调用", role="apricot")
resumed = diagram.box(115, 490, 350, 65, "running", "决定已记录，任务继续", role="key")

approval = diagram.box(45, 650, 205, 80, "批准 · approve", "执行工具", role="mint")
rejection = diagram.box(330, 650, 205, 80, "拒绝 · reject", "返回 tool_rejected", role="mint")
completed = diagram.box(115, 840, 350, 70, "completed", "模型可以正常结束任务", role="ok", shape="pill")

diagram.edge(queued, running, "run.started", src="B", dst="T")
diagram.edge(running, waiting, "tool.approval_required", src="B", dst="T")
diagram.edge(waiting, resumed, "tool.approval_resolved", src="B", dst="T")
diagram.edge(resumed, approval, src="BL", dst="T", points=[(202.5, 595), (147.5, 595)])
diagram.edge(resumed, rejection, src="BR", dst="T", points=[(377.5, 595), (432.5, 595)])
diagram.edge(approval, completed, src="B", dst="TL", points=[(147.5, 780), (202.5, 780)])
diagram.edge(rejection, completed, src="B", dst="TR", points=[(432.5, 780), (377.5, 780)])

diagram.box(45, 950, 490, 85, "另一个结束方式", "运行未结束时可取消，进入 cancelled。", role="note")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)

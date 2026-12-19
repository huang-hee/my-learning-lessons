"""差旅制度核对任务的状态和触发事件。

安装 diagram-kit 和 draw.io 桌面版后，将 drawio_kit.py 所在目录加入
PYTHONPATH，运行本脚本，在同目录生成 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17, label_size=20)
output = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "差旅制度核对任务",
    "从提交草稿到审核决定，事件必须发生在允许的状态",
    scheme="macaron",
)

start = diagram.dot(309, 136, "start")
queued = diagram.box(185, 184, 270, 66, "待开始", "Queued", role="lav")
running = diagram.box(185, 315, 270, 66, "核对中", "Running", role="lav")
awaiting = diagram.box(185, 446, 270, 70, "待审核", "AwaitingReview + 草稿", role="key")
approved = diagram.box(42, 628, 246, 69, "已批准", "Approved + 草稿", role="ok")
rejected = diagram.box(352, 628, 246, 69, "已驳回", "Rejected + 草稿和原因", role="bad")
end_left = diagram.dot(154, 745, "end")
end_right = diagram.dot(464, 745, "end")

diagram.edge(start, queued, src="B", dst="T")
diagram.edge(queued, running, "开始", src="B", dst="T")
diagram.edge(running, awaiting, "提交草稿", src="B", dst="T")
diagram.edge(awaiting, approved, "批准", src="L", dst="T", points=[(125, 481), (125, 565), (165, 565)])
diagram.edge(awaiting, rejected, "驳回", src="R", dst="T", points=[(515, 481), (515, 565), (475, 565)])
diagram.edge(approved, end_left, src="B", dst="T")
diagram.edge(rejected, end_right, src="B", dst="T")
diagram.panel(42, 802, 556, "时机不合法", ["没有对应的箭头时，返回拒绝并原样交回当前状态。"])
diagram.footer(42, 922, "读图：从上往下，线上文字是触发状态变化的事件。", w=556)

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")),
    str(output.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)

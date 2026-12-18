"""受控画布把交互写回应用状态，再由 props 刷新画布。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=18, sub_size=14, edge_label_size=14)
output = Path(__file__).with_suffix("")
diagram = Diagram("受控画布的回写", "一次交互怎样变成下一帧看到的图", scheme="macaron")

canvas = diagram.box(235, 105, 310, 68, "React Flow 画布", "拖动节点 · 连接端口 · 平移缩放", role="lav")
events = diagram.box(450, 244, 290, 68, "交互回调", "发出变更集、连接或新视口", role="lav")
draft = diagram.box(40, 244, 290, 68, "应用状态", "nodes · edges · viewport", role="key")

diagram.edge(canvas, events, "触发", src="R", dst="T", points=[(595, 139)])
diagram.edge(events, draft, "更新 state", src="L", dst="R")
diagram.edge(draft, canvas, "传回 props", src="T", dst="L", points=[(185, 139)])

diagram.panel(
    40,
    360,
    700,
    "同一组值给画布和快照",
    ["保存时记录 nodes、edges、viewport，恢复时一次替换三项。"],
)
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000))

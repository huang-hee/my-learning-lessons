"""绘制游标如何选择回放事件前缀。依赖 diagram-kit 和 draw.io 桌面版。"""

import os
from pathlib import Path
import sys

if "DIAGRAM_KIT_SCRIPTS" in os.environ:
    sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])

from drawio_kit import Diagram, TOKENS  # noqa: E402

TOKENS.update(node_size=23, sub_size=19, edge_label_size=19)

name = Path(__file__).with_suffix("")
d = Diagram("游标决定当前可见的事件", "以差旅制度录制的 3.5 秒为例", scheme="macaron")

replay = d.box(130, 120, 560, 68, "normalizeReplay", "按任务取日志，去重并按 seq 排列", role="lav")
cutoff = d.box(130, 233, 560, 68, "projectReplay(timeline, 3500)", "仅取 offsetMs ≤ 3500 的事件", role="key")
d.edge(replay, cutoff, src="B", dst="T")

prefix = d.box(43, 385, 340, 86, "已到达的 #1–#5", "播放到等待人工确认", role="ok")
future = d.box(435, 385, 340, 86, "稍后的 #6–#11", "涵盖确认、工具结果与完结", role="ext")
d.edge(cutoff, prefix, "进入投影", src="BL", dst="T")
d.edge(cutoff, future, "留在日志", src="BR", dst="T", dashed=True)

frame = d.box(43, 553, 340, 86, "当前页面", "核对提示与待确认参数", role="key")
d.edge(prefix, frame, src="B", dst="T")

source = str(name) + ".drawio"
d.save(source)
d.export(source, str(name) + ".png", scale=d.scale_for(4000))

"""配图：演练记录的六个阶段，每个阶段接受哪些事件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))

NAME = os.path.join(HERE, "record-states")

d = Diagram("演练记录的六个阶段", "线上写的是事件；没有画出来的，append 一律拒绝", scheme="macaron")

planned = d.box(30, 150, 170, 70, "planned", "还没发布", role="note")
released = d.box(315, 150, 170, 70, "released", "新版本有流量", role="lav")
degraded = d.box(600, 150, 170, 70, "degraded", "故障已注入", role="bad")
back = d.box(600, 350, 170, 70, "rolled_back", "已切回旧版本", role="apricot")
recovered = d.box(315, 350, 170, 70, "recovered", "确认恢复", role="mint")
closed = d.box(30, 350, 170, 70, "closed", "改进有人负责", role="note")

d.edge(planned, released, "publish", src="R", dst="L")
d.edge(released, degraded, "fault", src="R", dst="L")
d.line(730, 220, 730, 350, arrow="block")
d.text(736, 270, 80, 26, "rollback", size=15)
d.line(400, 220, 640, 350, arrow="block", dashed=True, points=[(400, 290), (640, 290)])
d.text(406, 256, 150, 26, "rollback", size=15)
d.edge(back, recovered, src="L", dst="R", key=True)
d.text(490, 392, 106, 26, "recover", size=15, align="center")
d.edge(recovered, closed, "close", src="L", dst="R")
d.text(300, 118, 200, 26, "window、publish 可重复", size=14, align="center")
d.text(600, 118, 170, 26, "window 可重复", size=14, align="center")
d.text(600, 428, 170, 26, "window 可重复", size=14, align="center")

d.footer(30, 470, "读图：虚线是放量时新版本自己坏了，不用注入故障就回滚。粗线要先有连续达标的窗口。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

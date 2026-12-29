"""配图：BFF 怎样把 Go 的事件序号接到自己的前缀后面，以及游标怎样取新事件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(subtitle_size=15, node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "event-offset")

d = Diagram("两段事件接成一条，偏移固定不变", "派发前已有 3 条，偏移就是 3", scheme="macaron")

X, W, GAP = 130, 84, 10


def cell(index, y, number, name, role, **extra):
    d.box(X + index * (W + GAP), y, W, 62, number, name, role=role, **extra)


d.text(40, 135, 84, 40, "BFF 自己\n的记录", size=15, bold=True)
for i, name in enumerate(("生成计划", "等待审批", "审批通过")):
    cell(i, 125, str(i + 1), name, "lav")

d.text(40, 235, 84, 40, "Go 的事件", size=15, bold=True)
for i, name in enumerate(("排队", "执行", "等待重试", "执行")):
    cell(i + 3, 225, str(i + 1), name, "peach")
    x = X + (i + 3) * (W + GAP) + W / 2
    d.line(x, 287, x, 345, arrow="block")
d.text(X + 60, 305, 200, 24, "每条都加 3", size=15, bold=True, align="right")

d.text(40, 360, 84, 40, "工作台\n看到的", size=15, bold=True)
for i, name in enumerate(("生成计划", "等待审批", "审批通过", "排队", "执行", "等待重试", "执行")):
    cell(i, 350, str(i + 1), name, "lav" if i < 3 else "peach")

cut = X + 5 * (W + GAP) - GAP / 2
d.line(cut, 335, cut, 470, dashed=True)
d.text(X, 428, cut - X - 10, 24, "已经显示过，游标 after=5", size=15, align="right")
d.text(cut + 10, 428, 180, 24, "这次只取 6 和 7", size=15, bold=True)

d.text(40, 480, 760, 48, "读图：偏移在派发那一刻锁定。Go 之后再写多少条，前面的序号都不变，\n所以页面只要记住一个数字就能接着读。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

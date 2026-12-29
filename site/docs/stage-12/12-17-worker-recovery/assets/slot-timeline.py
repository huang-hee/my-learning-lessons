"""配图：超时后马上归还名额，和等回调返回才归还，下游看到的并发不同。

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
NAME = os.path.join(HERE, "slot-timeline")

d = Diagram("名额 1 个，回调不理会取消", "每次尝试的时限是一格，回调要忙三格；时间从左往右", scheme="macaron")

X, STEP = 170, 78


def lane(y, name, start, width, label, role, align="center"):
    d.text(40, y, 120, 44, name, size=16, bold=True)
    d.box(X + start * STEP, y, width * STEP - 6, 44, label, role=role, size=16, align=align, extra="spacingLeft=14;spacingRight=14;")


d.text(40, 112, 600, 28, "超时就归还名额", size=17, bold=True)
lane(148, "第 1 次尝试", 0, 3, "调用中", "bad", "left")
lane(200, "第 2 次尝试", 1, 3, "调用中", "bad", "left")
lane(252, "第 3 次尝试", 2, 3, "调用中", "bad", "right")
d.line(X + 2 * STEP, 142, X + 2 * STEP, 306, dashed=True)
d.line(X + 3 * STEP - 6, 142, X + 3 * STEP - 6, 306, dashed=True)
d.text(X + 5 * STEP + 8, 200, 220, 48, "虚线之间\n下游同时有 3 个请求", size=16, bold=True)

d.text(40, 330, 600, 28, "等回调返回才归还", size=17, bold=True)
lane(366, "第 1 次尝试", 0, 3, "占着名额", "key")
lane(418, "第 2 次尝试", 3, 3, "占着名额", "key")
lane(470, "第 3 次尝试", 6, 2, "占着名额 …", "key")
d.text(X + 3 * STEP + 8, 366, 400, 44, "第 2 次要等第 1 次真的返回", size=16)

d.text(40, 536, 760, 24, "读图：慢了，但下游任何时候都只有 1 个请求。要快，得让回调理会取消。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

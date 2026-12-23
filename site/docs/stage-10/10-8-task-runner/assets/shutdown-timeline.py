"""配图：Shutdown 开始后，三个任务各自的结局。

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
NAME = os.path.join(HERE, "shutdown-timeline")

d = Diagram("Shutdown：不收新的，等执行中的，到期限才取消", "一个能按时做完，一个还在排队，一个到期限也没做完", scheme="macaron")

X0 = 170
rows = [("Submit", 140), ("任务甲", 214), ("任务乙", 288), ("任务丙", 362), ("Shutdown", 436)]
for name, y in rows:
    d.text(40, y, 120, 50, name, size=17, bold=True)

A, B = X0 + 150, X0 + 430
d.box(X0, 140, 146, 50, "接收", role="mint")
d.box(A + 4, 140, 446, 50, "返回 ErrClosed", role="note", dashed=True)
d.box(X0, 214, 300, 50, "执行", role="key")
d.box(X0 + 306, 214, 118, 50, "succeeded", role="mint", size=15)
d.box(X0, 288, 146, 50, "排队", role="peach")
d.box(A + 4, 288, 130, 50, "cancelled", role="note", size=15)
d.box(X0, 362, 426, 50, "执行", role="key")
d.box(B + 4, 362, 70, 50, "收尾", role="apricot")
d.box(B + 80, 362, 92, 50, "cancelled", role="note", size=14)
d.box(A + 4, 436, 272, 50, "等执行中的任务", role="lav")
d.box(B + 4, 436, 70, 50, "再等", role="apricot")
d.box(B + 80, 436, 92, 50, "返回错误", role="bad", size=15)

d.line(A, 126, A, 500, dashed=True)
d.line(B, 200, B, 500, dashed=True)
d.text(A - 90, 502, 180, 26, "调用 Shutdown", size=15, align="center")
d.text(B - 100, 502, 200, 26, "期限到，取消 ctx", size=15, align="center")

d.footer(40, 546, "读图：期限到了也不是马上返回，要等丙收到取消、退出之后。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

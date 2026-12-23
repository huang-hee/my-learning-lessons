"""配图：无缓冲和缓冲一格的 channel：发送方什么时候停住，数字来自 examples/buffers 的输出。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "handoff")

d = Diagram("发送方什么时候会停住", "发甲、乙、丙三个，接收方每个要处理 0.1 秒", scheme="macaron")

X0, SEC, BAR = 150, 180, 44  # 时间原点、0.1 秒的宽度、一条的高度


def axis(y, bottom):
    for i in range(4):
        x = X0 + i * SEC
        d.text(x - 30, y, 60, 20, f"{i / 10:.1f}s", size=14, color=d.t.muted, align="center")
        d.line(x, y + 22, x, bottom, dashed=True, width=1, color=d.t.border)


def lane(y, name):
    d.text(56, y, 90, BAR, name, size=15, bold=True)


def bar(y, start, length, text, role):
    return d.box(X0 + start * SEC + 4, y, length * SEC - 8, BAR, text, role=role, size=15)


def receiver(y):
    lane(y, "接收方")
    for i, item in enumerate("甲乙丙"):
        bar(y, i, 1, f"处理{item}", "lav")


# 无缓冲
d.group(40, 110, 680, 262, "① 无缓冲：接收方来取，才发得出去", label_size=16)
axis(142, 356)
lane(176, "发送方")
bar(176, 0, 1, "发乙，停住", "bad")
bar(176, 1, 1, "发丙，停住", "bad")
bar(176, 2, 0.6, "结束", "pending")
receiver(300)
for i, item in enumerate("甲乙丙"):
    x = X0 + i * SEC
    d.line(x, 176, x, 298, arrow="block", width=2, color=d.t.stroke("key"))
    d.text(x + 10, 244, 90, 22, f"交出{item}", size=14)

# 缓冲一格
d.group(40, 392, 680, 292, "② 缓冲一格：先放着，格子满了才停住", label_size=16)
axis(424, 668)
lane(458, "发送方")
bar(458, 0, 1, "发丙，停住", "bad")
bar(458, 1, 0.6, "结束", "pending")
lane(535, "缓冲")
bar(535, 0, 1, "乙", "mint")
bar(535, 1, 1, "丙", "mint")
bar(535, 2, 1, "空", "pending")
receiver(612)

d.text(40, 702, 680, 24, "读图：红色是发送方停住的时间。缓冲只是把停住往后推，格子一满还是要等。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

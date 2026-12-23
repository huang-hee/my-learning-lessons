"""配图：三个虚拟线程、两个载体线程：等待时卸下，等到了再挂上，可能换一个载体。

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
NAME = os.path.join(HERE, "mount-unmount")

d = Diagram("等的时候卸下，等到了再挂上", "三个虚拟线程 A、B、C，两个载体线程", scheme="macaron")

COLS = [150, 310, 470, 630]
W = 140
for i, (x, note) in enumerate(zip(COLS, ["A、B 在执行", "A 要等响应", "A 的响应到了，B 要等", "C 做完了"])):
    d.badge(x + W / 2 - 13, 104, i + 1)
    d.text(x - 10, 134, W + 20, 24, note, size=14, align="center")

d.group(30, 170, 750, 180, "载体线程（平台线程，个数约等于 CPU 核数）", label_size=15)
d.text(44, 210, 100, 46, "worker-1", size=16, bold=True)
d.text(44, 286, 100, 46, "worker-2", size=16, bold=True)
d.group(30, 440, 750, 120, "堆内存", label_size=15)
d.text(44, 484, 100, 46, "没有载体的", size=16, bold=True)

ROLE = {"A": "key", "B": "peach", "C": "mint"}


def cell(col, y, name, text):
    if name is None:
        return d.box(COLS[col], y, W, 46, text, role="white", bold=False)
    return d.box(COLS[col], y, W, 46, f"{name}  {text}", role=ROLE[name])


a1 = cell(0, 210, "A", "执行")
cell(1, 210, "C", "执行")
cell(2, 210, "C", "执行")
cell(3, 210, None, "空闲")
cell(0, 286, "B", "执行")
b2 = cell(1, 286, "B", "执行")
a3 = cell(2, 286, "A", "接着执行")
cell(3, 286, "A", "接着执行")
c1 = cell(0, 484, "C", "排队")
a2 = cell(1, 484, "A", "等响应")
b3 = cell(2, 484, "B", "等响应")
cell(3, 484, "B", "等响应")

d.edge(a1, a2, src="R", dst=(0.25, 0), points=[(300, 233), (300, 420), (345, 420)])
d.edge(a2, a3, src=(0.75, 0), dst=(0.25, 1), points=[(415, 400), (505, 400)])
d.text(160, 372, 134, 44, "卸下：把栈\n存到堆里", size=14, align="right")
d.text(515, 376, 260, 44, "挂上：栈搬回来，从停下的地方\n继续，载体换成了 worker-2", size=14)
d.text(30, 584, 750, 26, "读图：每一列是一个时刻。载体线程一直有事做，等待的虚拟线程只占一小块堆内存。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

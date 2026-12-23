"""配图：examples/hotspot 的火焰图，说明 flat 和 cum。比例按代码里写定的份数画。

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
NAME = os.path.join(HERE, "flame-graph")

d = Diagram("火焰图：宽度是 cum，下面没盖住的部分是 flat", "examples/hotspot 一共 10 份活，每个函数干几份写在代码里", scheme="macaron")

X0, U, H = 40, 72, 58


def frame(start, units, row, title, sub, role, **extra):
    d.box(X0 + start * U, 130 + row * (H + 6), units * U - 4, H, title, sub, role=role, **extra)


frame(0, 10, 0, "handle", "cum 10 份，flat 1 份", "lav")
frame(0, 5, 1, "parse", "cum 5 份，flat 2 份", "peach")
frame(5, 4, 1, "render", "cum 4 份，flat 0", "mint")
frame(9, 1, 1, "自己", "1 份", "note", dashed=True)
frame(0, 3, 2, "checksum", "3 份", "key", sub_color=d.t.bg)
frame(3, 2, 2, "自己", "2 份", "note", dashed=True)
frame(5, 4, 2, "checksum", "4 份", "key", sub_color=d.t.bg)

y = d.panel(40, 340, 716, "同一个函数出现两次，top 里合成一行", [
    "checksum：flat 3 + 4 = 7 份，cum 也是 7 份，它不再调用别人。",
    "render：cum 4 份，flat 0。慢的不是它，是它调用的 checksum。",
])
d.footer(40, y + 20, "读图：上面的调用下面的。横向只表示占多少，不表示先后。真实的火焰图没有虚线框，那里是空白。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

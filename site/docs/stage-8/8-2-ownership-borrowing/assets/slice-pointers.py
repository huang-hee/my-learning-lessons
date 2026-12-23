"""配图：&String 指向栈上的头，&str 直接指向堆上文本的一段。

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
NAME = os.path.join(HERE, "slice-pointers")

d = Diagram("&String 指向头，&str 指向文本的一段", 'identity 是 "差旅/expense-policy"，21 个字节', scheme="macaron")

CELL_W, CELL_H = 92, 44


def cells(x, y, values, role):
    boxes = [
        d.box(x + i * CELL_W, y, CELL_W, CELL_H, value, role=role, shape="square", bold=False)
        for i, value in enumerate(values)
    ]
    return boxes[0]


def name(x, y, title, kind):
    d.text(x, y, 200, 24, title, size=16, bold=True)
    d.text(x, y + 23, 200, 20, kind, size=14, color=d.t.muted)


d.group(40, 110, 780, 190)
d.text(60, 120, 300, 24, "栈", size=16, bold=True)
name(60, 150, "&identity", "&String · 8 字节")
whole = cells(250, 150, ["指针"], "lav")
d.text(420, 150, 390, CELL_H, "只有一个地址，要先找到头，\n再从头里找到文本", size=15)
name(60, 234, "identity", "String · 24 字节")
identity = cells(250, 234, ["指针", "长 21", "容量 21"], "peach")

d.group(40, 320, 780, 116)
d.text(500, 330, 300, 24, "堆：文本只有一份", size=16, bold=True, align="right")
x, starts = 90, {}
for text, size, offset in [("差", 3, "0"), ("旅", 3, "3"), ("/", 1, "6"), ("expense-policy", 14, "7")]:
    d.text(x + 4, 352, 30, 20, offset, size=14, color=d.t.muted)
    starts[offset] = d.box(x, 374, size * 32, CELL_H, text, role="mint", shape="square")
    x += size * 32

d.group(40, 456, 780, 170)
d.text(60, 584, 300, 24, "栈", size=16, bold=True)
library = cells(92, 486, ["指针", "长 6"], "lav")
name(92, 534, "&identity[..6]", "&str · 16 字节")
document = cells(316, 486, ["指针", "长 14"], "lav")
name(316, 534, "&identity[7..]", "&str · 16 字节")
d.text(530, 486, 280, 66, "地址直接指到文本中间，\n自己带着长度，用的时候\n不再经过 identity", size=15)

d.edge(whole, identity, src="B", dst="T")
d.edge(identity, starts["0"], src="B", dst="T", points=[(296, 310), (138, 310)])
d.edge(library, starts["0"], src="T", dst="B")
d.edge(document, starts["7"], src="T", dst=((362 - 314) / 448, 1))

d.legend(40, 644, [("peach", "拥有文本的 String"), ("lav", "借来的引用"), ("mint", "文本字节")])
d.footer(40, 674, "读图：箭头是格子里的指针，文本上方的数字是起始字节。一个汉字占 3 个字节，斜杠占 1 个。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

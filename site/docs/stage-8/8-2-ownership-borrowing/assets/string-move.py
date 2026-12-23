"""配图：移动只搬栈上的头，clone 才复制堆上的内容。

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
NAME = os.path.join(HERE, "string-move")

d = Diagram("移动只搬头，clone 才复制内容", "String 的头在栈上，文本内容在堆上", scheme="macaron")

NAME_X, CELL_X, CELL_W, CELL_H = 60, 170, 82, 42
HEAP_X, HEAP_W = 560, 220


def header(y, name, role="peach", note=None):
    """栈上的一个 String：名字加指针、长度、容量三格。返回第一格。"""
    d.text(NAME_X, y, 108, CELL_H, name, size=16, bold=True, color=d.t.muted if role == "pending" else None)
    first = None
    for i, value in enumerate(["指针", "长 6", "容量 6"]):
        cell = d.box(CELL_X + i * CELL_W, y, CELL_W, CELL_H, value, role=role, shape="square", bold=False)
        first = first or cell
    if note:
        d.text(CELL_X + 3 * CELL_W + 10, y, 100, CELL_H, note, size=14, color=d.t.muted)
    return first


def heap(y, role="mint"):
    return d.box(HEAP_X, y, HEAP_W, CELL_H, "t r a v e l", role=role, shape="square")


def stage(y, h, title):
    d.group(40, y, 780, h)
    d.text(60, y + 12, 480, 24, title, size=16, bold=True)
    d.text(HEAP_X, y + 12, HEAP_W, 24, "堆", size=16, bold=True)


stage(110, 104, '① let original = String::from("travel");')
d.edge(header(154, "original"), heap(154), src="B", dst="L", points=[(211, 204), (535, 204), (535, 175)])

stage(230, 156, "② let owner = original;　移动")
header(274, "original", role="pending", note="不能再读")
d.edge(header(330, "owner"), heap(330), src="B", dst="L", points=[(211, 380), (535, 380), (535, 351)])

stage(402, 156, "③ let copy = owner.clone();　复制")
d.edge(header(446, "owner"), heap(446), src="T", dst="L", points=[(211, 438), (535, 438), (535, 467)])
d.edge(header(502, "copy"), heap(502, role="key"), src="B", dst="L", points=[(211, 552), (535, 552), (535, 523)])

d.legend(40, 578, [("peach", "可以使用的 String"), ("pending", "已经移走"), ("mint", "原来的内容"), ("key", "新申请并复制的内容")])
d.footer(40, 610, "读图：第 ② 步堆上什么都没动，只是指向它的头换了主人。每份内容始终只有一个主人。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

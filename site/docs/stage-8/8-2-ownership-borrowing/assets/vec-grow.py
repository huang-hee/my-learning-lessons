"""配图：push 换了一块更大的内存，之前借出的引用指着已归还的旧内存。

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
NAME = os.path.join(HERE, "vec-grow")

d = Diagram("push 可能搬家，旧的引用就悬空了", "Rust 拒绝编译的那段代码，如果真的执行会发生什么", scheme="macaron")

CELL_W, CELL_H = 92, 44
HEAP_X = 470


def vector(y, length, capacity):
    d.text(60, y, 100, CELL_H, "versions", size=16, bold=True)
    first = None
    for i, value in enumerate(["指针", f"长 {length}", f"容量 {capacity}"]):
        cell = d.box(160 + i * 76, y, 76, CELL_H, value, role="peach", shape="square", bold=False)
        first = first or cell
    return first


def view(y):
    d.text(60, y, 100, CELL_H, "first", size=16, bold=True)
    return d.box(160, y, 76, CELL_H, "指针", role="lav", shape="square", bold=False)


def cells(y, values, role="mint"):
    boxes = [
        d.box(HEAP_X + i * 80, y, 80, CELL_H, value, role=role if value else "pending", shape="square")
        for i, value in enumerate(values)
    ]
    return boxes[0]


def stage(y, h, title):
    d.group(40, y, 780, h)
    d.text(60, y + 12, 740, 24, title, size=16, bold=True)


stage(110, 170, "① let first = &versions[0];　借用第一个元素")
heap = cells(154, ["v1"])
d.edge(vector(154, 1, 1), heap, src="T", dst="T", points=[(198, 146), (510, 146)])
d.edge(view(220), heap, src="R", dst="B", points=[(510, 242)])

stage(296, 236, '② versions.push("v2");　容量不够，换一块更大的')
new = cells(340, ["v1", "v2", "", ""])
d.edge(vector(340, 2, 4), new, src="T", dst="T", points=[(198, 332), (510, 332)])
old = d.box(HEAP_X, 460, 80, CELL_H, "已归还", role="pending", shape="square", bold=False)
d.edge(view(460), old, src="R", dst="L", key=True, color=d.t.roles["key"][1], dashed=True)
d.text(560, 448, 250, 66, "旧内存已经归还，first 还指着它。\n读到什么没有保证，\n这叫悬垂指针", size=14)
d.text(HEAP_X, 392, 330, 40, "内容搬到了新地方，versions 的指针跟着更新，\nfirst 没有人通知", size=14)

d.legend(40, 552, [("peach", "拥有者"), ("lav", "共享引用"), ("mint", "堆上的元素"), ("pending", "空位或已归还")])
d.footer(40, 582, "读图：Rust 在编译时就拒绝 ②，因为 first 后面还要用。图里省略了每个 String 自己的内容。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

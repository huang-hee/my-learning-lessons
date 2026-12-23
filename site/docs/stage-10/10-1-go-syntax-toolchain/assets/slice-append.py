"""配图：切片头和底层数组，append 前后分别指向哪里。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "slice-append")

d = Diagram("切片是一个小小的头，数据在底层数组里", "append 之后，a 和 b 还看着同一份数据吗", scheme="macaron")

LEFT, HEAD_W, HEAD_H = 60, 170, 60
ARRAY_X, CELL_W, CELL_H = 320, 58, 48


def array(y, values, changed=(), spare=0):
    """画一段底层数组，返回第一个格子；changed 是这一步被改写的下标，spare 是还没用到的容量。"""
    first = None
    for i, value in enumerate(values + [""] * spare):
        role = "key" if i in changed else ("pending" if i >= len(values) else "mint")
        extra = f"strokeColor={d.t.bg};" if role == "key" else ""
        cell = d.box(ARRAY_X + i * CELL_W, y, CELL_W, CELL_H, str(value), role=role, shape="square", extra=extra)
        first = first or cell
    return first


def head(y, name, length, capacity, role):
    return d.box(LEFT, y, HEAD_W, HEAD_H, name, f"len {length} · cap {capacity}", role=role)


def stage(y, h, title):
    d.group(40, y, 780, h)
    d.text(60, y + 12, 740, 24, title, size=16, bold=True)


# ① 切片表达式不复制数据
stage(110, 190, "① b := a[:2]　只新建了一个切片头")
a = head(154, "a", 4, 4, "lav")
b = head(226, "b", 2, 4, "peach")
cell = array(160, [10, 20, 30, 40])
d.edge(a, cell, src="R", dst="L")
d.edge(b, cell, src="R", dst="B")
d.text(420, 236, 390, 44, "两个头指向同一个底层数组，\nb 的容量一直到数组末尾", size=15)

# ② 容量够，写进同一个数组
stage(320, 190, "② b = append(b, 77)　容量够，写进原来的数组")
a = head(364, "a", 4, 4, "lav")
b = head(436, "b", 3, 4, "peach")
cell = array(370, [10, 20, 77, 40], changed=(2,))
d.edge(a, cell, src="R", dst="L")
d.edge(b, cell, src="R", dst="B")
d.text(420, 446, 390, 44, "a[2] 原来是 30，现在也变成了 77", size=15)

# ③ 容量不够，换新数组
stage(530, 190, "③ b = append(b, 78, 79)，再执行 b[0] = 99")
a = head(574, "a", 4, 4, "lav")
b = head(646, "b", 5, 8, "peach")
old = array(580, [10, 20, 77, 40])
new = array(652, [99, 20, 77, 78, 79], changed=(0, 3, 4), spare=3)
d.edge(a, old, src="R", dst="L")
d.edge(b, new, src="R", dst="L")
d.text(570, 582, 240, 44, "a 还在旧数组上，\nb[0] = 99 影响不到它", size=15)

d.legend(
    40,
    740,
    [("lav", "切片头 a"), ("peach", "切片头 b"), ("mint", "数组里的元素"), ("key", "这一步写入的")],
)
d.footer(40, 772, "读图：箭头是切片头里的指针。第 ③ 步容量不够，append 先把数据复制到更大的新数组。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

"""配图：定长的值直接放在栈上，String 和 Vec 在栈上只放一个头，内容在堆上。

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
NAME = os.path.join(HERE, "value-layout")

d = Diagram("一个值占多少字节、放在哪里", "定长的值直接放在栈上，会变长的内容放到堆上", scheme="macaron")

NAME_X, CELL_X, CELL_H = 60, 210, 44
HEAP_X = 560


def row(y, name, kind, cells, role, width):
    """栈上的一个变量：左边是名字和类型，右边是它占的格子。返回第一个格子。"""
    d.text(NAME_X, y - 2, 146, 24, name, size=16, bold=True)
    d.text(NAME_X, y + 22, 146, 20, kind, size=14, color=d.t.muted)
    first = None
    for i, value in enumerate(cells):
        cell = d.box(CELL_X + i * width, y, width, CELL_H, value, role=role, shape="square", bold=False)
        first = first or cell
    return first


d.group(40, 110, 470, 470)
d.text(60, 122, 430, 26, "栈：main 的局部变量", size=16, bold=True)

row(162, "nights", "u32 · 4 字节", ["2"], "mint", 92)
row(222, "grade", "char · 4 字节", ["甲"], "mint", 92)
row(282, "limits", "[u32; 3] · 12 字节", ["500", "650", "700"], "mint", 92)
library = row(362, "library", "&str · 16 字节", ["指针", "长 6"], "lav", 92)
identity = row(432, "identity", "String · 24 字节", ["指针", "长 6", "容量 6"], "peach", 92)
amounts = row(502, "amounts", "Vec<u32> · 24 字节", ["指针", "长 2", "容量 4"], "peach", 92)

d.group(540, 110, 280, 270)
d.text(560, 122, 250, 26, "程序文件里的只读数据", size=16, bold=True)
literal = d.box(HEAP_X, 362 - 70, 240, CELL_H, "t r a v e l", role="note", shape="square")
d.text(560, 162, 240, 110, "写在源码里的 \"travel\"，\n编译时放进可执行文件，\n程序运行期间一直在", size=15)

d.group(540, 400, 280, 180)
d.text(560, 408, 250, 24, "堆：运行时申请的内存", size=16, bold=True)
text = d.box(HEAP_X, 442, 240, CELL_H, "t r a v e l", role="key", shape="square")
nums = None
for i, value in enumerate(["300", "800", "", ""]):
    role = "key" if value else "pending"
    extra = f"strokeColor={d.t.bg};" if value else ""
    cell = d.box(HEAP_X + i * 60, 512, 60, CELL_H, value, role=role, shape="square", extra=extra)
    nums = nums or cell

d.edge(library, literal, src="T", dst="L", points=[(256, 350), (525, 350), (525, 314)])
d.edge(identity, text, src="B", dst="L", points=[(256, 488), (525, 488), (525, 464)])
d.edge(amounts, nums, src="B", dst="L", points=[(256, 562), (525, 562), (525, 534)])

d.legend(40, 600, [("mint", "值就在栈上"), ("lav", "借来的视图"), ("peach", "拥有堆内存的头"), ("pending", "还没用到的容量")])
d.footer(40, 632, "读图：箭头是格子里的指针。字节数是 64 位系统上的结果。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

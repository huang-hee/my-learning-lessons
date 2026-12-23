"""配图：G1 把堆切成同样大的区域；混合回收只挑一部分老年代区域。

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
NAME = os.path.join(HERE, "g1-regions")

d = Diagram("G1 的区域和一次混合回收", "每格是一个区域，-Xmx256m 时一格 1 MB，左右是同样的 16 格", scheme="macaron")

ROLE = {"E": "mint", "S": "peach", "O": "lav", "H": "apricot", "": "note", "x": "key"}
LABEL = {"E": "E", "S": "S", "O": "O", "H": "H", "": "空", "x": "O"}


def heap(x, y, rows):
    for r, row in enumerate(rows):
        for c, kind in enumerate(row):
            d.box(x + c * 88, y + r * 66, 78, 56, LABEL[kind], role=ROLE[kind], size=17)


d.group(40, 112, 380, 330, "Pause Young (Mixed) 之前")
heap(61, 160, [["E", "O", "E", "x"], ["O", "", "H", "H"], ["x", "O", "S", "E"], ["", "O", "x", "O"]])
d.group(470, 112, 380, 330, "之后")
heap(491, 160, [["", "O", "", ""], ["O", "S", "H", "H"], ["", "O", "", ""], ["O", "O", "", "O"]])

rules = d.box(40, 480, 380, 110, "收哪些", "E 和 S 全部，外加并发标记算出来\n垃圾最多的几个 O", role="key")
move = d.box(470, 480, 380, 110, "怎么收", "把活的对象复制到空区域，\n原来的区域整格清空", role="ext")
d.edge(rules, move, src="R", dst="L")

d.legend(40, 616, [("mint", "E：Eden"), ("peach", "S：Survivor"), ("lav", "O：Old"), ("key", "这次选中的 Old"), ("apricot", "H：大对象"), ("note", "空闲")])
d.footer(40, 648, "读图：同一代的区域不必挨着。一个大对象占了两个相连的 H 区域，回收时不移动它。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

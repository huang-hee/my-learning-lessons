"""配图：枚举的大小由最大的变体决定，再加一个标记；指针不会是 0，所以 Option<Box<u32>> 不用另加标记。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "enum-layout")

d = Diagram("枚举值占多少字节", "每个变体都占同样大的地方，标记说明现在是哪一个", scheme="macaron")

CELL_X, TAG_W, CELL_H = 270, 90, 46


def row(y, name, cells):
    """一个变体：左边是名字，右边依次是它占的格子（文字、角色、宽度）。"""
    d.text(62, y + 8, 204, 30, name, size=17, bold=True)
    x = CELL_X
    for value, role, width in cells:
        d.box(x, y, width, CELL_H, value, role=role, shape="square", bold=False)
        x += width


d.group(40, 110, 660, 226)
d.text(62, 122, 620, 28, "Task：标记 4 字节 + 最大的变体 1024 字节 = 1028", size=17, bold=True)
row(164, "Running", [("标记", "lav", TAG_W), ("空着", "pending", 320)])
row(218, "Awaiting", [("标记", "lav", TAG_W), ("版本", "mint", 70), ("额度", "mint", 70), ("空着", "pending", 180)])
row(272, "Snapshot", [("标记", "lav", TAG_W), ("256 个 u32", "mint", 320)])

d.group(40, 356, 660, 172)
d.text(62, 368, 620, 28, "Option<u32>：标记 4 字节 + 数字 4 字节 = 8", size=17, bold=True)
row(410, "None", [("标记", "lav", TAG_W), ("空着", "pending", 90)])
row(464, "Some(650)", [("标记", "lav", TAG_W), ("650", "mint", 90)])

d.group(40, 548, 660, 172)
d.text(62, 560, 620, 28, "Option<Box<u32>>：只有一个指针 = 8", size=17, bold=True)
row(602, "None", [("0", "lav", 220)])
row(656, "Some(Box)", [("堆上的地址，不会是 0", "mint", 220)])

d.legend(40, 740, [("lav", "说明是哪个变体"), ("mint", "变体带的数据"), ("pending", "没用到的空间")])
d.footer(40, 772, "读图：每一行是同一个枚举的一种值。字节数是 64 位系统上的结果。", w=660)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

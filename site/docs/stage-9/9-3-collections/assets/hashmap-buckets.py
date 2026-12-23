"""配图：HashMap 的桶，扩容前后同一批键各在哪里。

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
NAME = os.path.join(HERE, "hashmap-buckets")

d = Diagram("HashMap：先算出在哪个桶，再在桶里逐个比较", "放进第 13 个键，16 个桶变成 32 个，键怎么搬", scheme="macaron")

# 一个键怎么找到自己的桶
d.group(40, 110, 790, 130)
d.text(60, 120, 500, 26, "找桶：以 r12 为例", size=17, bold=True)
steps = [
    ("hashCode()", "r12 → 111123"),
    ("混合高低位", "h ^ (h >>> 16)"),
    ("& (桶数 - 1)", "只留最低几位"),
    ("逐个比较", "哈希相同再 equals"),
]
previous = None
for i, (title, sub) in enumerate(steps):
    node = d.box(60 + i * 195, 160, 165, 62, title, sub, role="lav")
    if previous:
        d.edge(previous, node, src="R", dst="L")
    previous = node

ROW_H, BUCKET_W, NODE_W = 58, 90, 150


def row(y, index, keys, moved=False):
    left = d.box(60, y, BUCKET_W, 44, f"桶 {index}", role="peach", shape="square")
    for i, (key, bits) in enumerate(keys):
        node = d.box(210 + i * 240, y, NODE_W, 44, f"{key}　…{bits}", role="key" if moved else "mint")
        d.edge(left, node, src="R", dst="L")
        left = node


d.group(40, 260, 790, 230)
d.text(60, 270, 760, 26, "16 个桶，12 个键：下标取哈希的最低 4 位", size=17, bold=True)
row(306, 2, [("r4", "00010"), ("r12", "10010")])
row(306 + ROW_H, 3, [("r5", "00011"), ("r11", "10011")])
row(306 + 2 * ROW_H, 15, [("r1", "11111")])

d.group(40, 510, 790, 350)
d.text(60, 520, 760, 26, "32 个桶，13 个键：下标取最低 5 位，只看多出来的那一位", size=17, bold=True)
row(556, 2, [("r4", "00010")])
row(556 + ROW_H, 3, [("r5", "00011")])
row(556 + 2 * ROW_H, 18, [("r12", "10010")], moved=True)
row(556 + 3 * ROW_H, 19, [("r11", "10011")], moved=True)
row(556 + 4 * ROW_H, 31, [("r1", "11111")], moved=True)
d.text(400, 556, 420, 44, "多出来的位是 0：留在原来的下标", size=16)
d.text(400, 556 + ROW_H, 420, 44, "3 号桶也一样", size=16)
d.text(400, 556 + 2 * ROW_H, 420, 44, "多出来的位是 1：搬到 原下标 + 16", size=16)
d.text(400, 556 + 3 * ROW_H, 420, 44, "3 + 16 = 19", size=16)
d.text(400, 556 + 4 * ROW_H, 420, 44, "15 + 16 = 31", size=16)

d.legend(40, 880, [("peach", "桶"), ("mint", "键值对，留在原下标"), ("key", "扩容时搬走的")])
d.footer(40, 912, "读图：键后面的数字是哈希的最低 5 位。只画出 3 个桶，其余的桶省略。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

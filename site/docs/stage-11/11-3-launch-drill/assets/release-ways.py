"""配图：滚动、蓝绿、金丝雀三种发布方式，新版本刚开始接流量时的样子。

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

NAME = os.path.join(HERE, "release-ways")

d = Diagram("三种发布方式，v2 刚开始接流量时", "每个方块是一个实例，下面写着它分到的流量", scheme="macaron")

ROWS = [
    ("滚动", "一个一个换", [("v2", "33%", 1), ("v1", "33%", 0), ("v1", "33%", 0)], "回滚：再滚一遍", "分钟级"),
    ("蓝绿", "两套都在，一次切", [("v1", "0%", 0), ("v1", "0%", 0), ("v2", "50%", 1), ("v2", "50%", 1)], "回滚：入口切回去", "秒级，要两倍机器"),
    ("金丝雀", "先放一小部分", [("v1", "45%", 0), ("v1", "45%", 0), ("v2", "10%", 1)], "回滚：比例改成 0", "秒级，要能按比例分"),
]
for index, (name, how, boxes, back, cost) in enumerate(ROWS):
    y = 120 + index * 120
    d.band(20, y, 780, 104, "", label_w=780)
    d.text(36, y + 22, 150, 30, name, size=18, bold=True)
    d.text(36, y + 54, 150, 26, how, size=14)
    for at, (version, share, new) in enumerate(boxes):
        idle = share == "0%"
        d.box(190 + at * 92, y + 18, 82, 68, version, share,
              role="note" if idle else ("apricot" if new else "mint"), dashed=idle)
    d.text(576, y + 22, 216, 30, back, size=16, bold=True)
    d.text(576, y + 54, 216, 26, cost, size=14)

d.legend(24, 494, [("mint", "旧版本"), ("apricot", "新版本"), ("note", "开着，没有流量")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

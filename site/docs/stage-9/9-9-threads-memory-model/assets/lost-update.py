"""配图：两个线程各执行一次 value++，读、加、写交错在一起，只多了一。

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
NAME = os.path.join(HERE, "lost-update")

d = Diagram("两个线程各加一次，只多了一", "value++ 是读、加、写三步，中间可以插进别的线程", scheme="macaron")

COLUMNS = [(110, "线程 a", "lav"), (330, "value 字段", "white"), (550, "线程 b", "mint")]
W, H, TOP, ROW = 200, 50, 160, 66
for x, name, _ in COLUMNS:
    d.text(x, 116, W, 30, name, size=17, bold=True, align="center")

STEPS = [
    ("a", "getfield", "读到 5", "5"),
    ("b", "getfield", "也读到 5", "5"),
    ("a", "iadd", "手里算出 6", "5"),
    ("b", "iadd", "手里也算出 6", "5"),
    ("a", "putfield", "写回 6", "6"),
    ("b", "putfield", "又写回 6", "6"),
]
for i, (who, op, what, value) in enumerate(STEPS):
    y = TOP + i * ROW
    d.badge(56, y + 12, i + 1)
    x, _, role = COLUMNS[0 if who == "a" else 2]
    step = d.box(x, y, W, H, f"{op}：{what}", role=role, size=15)
    field = d.box(380, y, 100, H, value, role="key" if op == "putfield" else "white", shape="square")
    if op == "iadd":
        continue
    read = op == "getfield"
    if who == "a":
        s, t, src, dst = (field, step, "L", "R") if read else (step, field, "R", "L")
    else:
        s, t, src, dst = (field, step, "R", "L") if read else (step, field, "L", "R")
    d.edge(s, t, src=src, dst=dst)

d.footer(40, 570, "读图：从上往下是时间。b 写回的 6 盖掉了 a 写回的 6，加了两次，结果只多了一。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

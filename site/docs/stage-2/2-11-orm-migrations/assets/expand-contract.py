"""配图：三步变更的时间线。代码 v1、v2、v3 依次上线下线，迁移 ①②③ 各在什么时候执行，表里各有哪些列。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "expand-contract")

d = LessonDiagram("三步变更：把 content 换成 parts", "每一步执行时，正在运行的两版代码都能读写", scheme="macaron")

LABEL_W, X0, COL, GAP = 120, 150, 200, 40
TOP = 120
cols = [X0 + i * (COL + GAP) for i in range(4)]
right = cols[-1] + COL

# 迁移标记：两列之间的竖线和上方的说明
steps = [("① 先加", "加 parts 列\ncontent 改成可空"), ("② 回填", "parts 为空的行\n按 content 补上"), ("③ 最后删", "删 content 列\nparts 不能为空")]
# 先画竖线，后面画的代码条盖在它上面
for i in range(3):
    x = cols[i] + COL + GAP / 2
    d.line(x, TOP + 74, x, TOP + 480, dashed=True)
for i, (title, sub) in enumerate(steps):
    x = cols[i] + COL + GAP / 2
    d.box(x - 95, TOP, 190, 74, title, sub=sub, role="key")

# 三版代码各自在线的时间
y = TOP + 110
d.text(20, y, LABEL_W, 60, "线上代码", size=17, bold=True, align="center")
bars = [
    ("v1 旧版", "只读写 content", "peach", 0, 1, 0),
    ("v2 过渡版", "两列都写，读 parts，为空时退回 content", "mint", 1, 2, 1),
    ("v3 新版", "只读写 parts", "lav", 2, 3, 2),
]
for title, sub, role, first, last, row in bars:
    by = y + row * 70
    d.box(cols[first] + 10, by, cols[last] + COL - cols[first] - 20, 56, title, sub=sub, role=role)

# 表里有什么
y2 = y + 3 * 70 + 30
d.text(20, y2, LABEL_W, 76, "messages 表", size=17, bold=True, align="center")
tables = [
    "content 不能为空",
    "content 可空\nparts 可空\n旧版写的行为空",
    "content 可空\nparts 可空\n每一行都有",
    "parts 不能为空",
]
for x, s in zip(cols, tables):
    d.box(x + 10, y2, COL - 20, 76, s, role="white", bold=False, size=15)

y3 = y2 + 100
d.text(20, y3, LABEL_W, 56, "同时在线", size=17, bold=True, align="center")
for x, s in zip(cols, ["v1", "v1 和 v2", "v2 和 v3", "v3"]):
    d.box(x + 10, y3, COL - 20, 56, s, role="soft", bold=True, size=16)

d.footer(20, y3 + 76, "读图：① 之后 v2 才能上线；v1 全部下线后才回填、上线 v3；v2 全部下线后才执行 ③。", w=right)
export(d, NAME)

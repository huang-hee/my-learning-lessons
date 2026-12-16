"""配图：同一个 exports，不同的使用方各从左往右找，停在第一个认得的条件上，落到不同的文件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "exports-match")

d = Diagram(
    "exports 的条件怎么匹配",
    "按书写顺序从左往右找，停在第一个认得的条件上，后面的不再看",
    scheme="macaron",
)

LABEL_X, LABEL_W = 40, 236
COND_X0, COND_W, GAP = LABEL_X + LABEL_W + 16, 128, 12
CONDS = ['"types"', '"module-sync"', '"module"', '"default"']
FILE_X = COND_X0 + len(CONDS) * (COND_W + GAP) + 4
FILE_W = 178
TOP = 112

# 表头：exports 里 "." 的四项，按书写顺序
d.text(LABEL_X, TOP, LABEL_W, 30, "谁在找", size=15, bold=True)
for i, name in enumerate(CONDS):
    d.box(COND_X0 + i * (COND_W + GAP), TOP, COND_W, 34, name, role="lav", size=15)
d.text(FILE_X, TOP, FILE_W, 30, "落到的文件", size=15, bold=True, align="center")
d.line(
    COND_X0,
    TOP + 48,
    COND_X0 + len(CONDS) * (COND_W + GAP) - GAP,
    TOP + 48,
    arrow="block",
)
d.text(COND_X0, TOP + 52, 520, 22, "书写顺序 = 匹配顺序", size=13, color=d.t.muted)

# 每一行：前面不认的条件、命中的条件、落到的文件
ROWS = [
    ("TypeScript", "nodenext、bundler 都一样", 0, "dist/index.d.ts"),
    ("新版 Node 的 import", "有 require(esm)", 1, "dist/index.js"),
    ("新版 Node 的 require", "有 require(esm)", 1, "dist/index.js"),
    ("Vite 等打包工具", "认 module，不认 module-sync", 2, "dist/index.js"),
    ("没有 require(esm) 的 Node", "import 和 require 都一样", 3, "dist/index.cjs"),
]
y = TOP + 90
ROW_H, ROW_GAP = 64, 14
for title, sub, hit, file in ROWS:
    d.box(LABEL_X, y, LABEL_W, ROW_H, title, sub, role="peach")
    cells = []
    for i in range(hit + 1):
        x = COND_X0 + i * (COND_W + GAP)
        if i < hit:
            cells.append(d.box(x, y + 12, COND_W, ROW_H - 24, "不认，跳过", role="pending", size=14, bold=False))
        else:
            cells.append(d.box(x, y + 8, COND_W, ROW_H - 16, "命中", role="key", size=15))
    target = d.box(FILE_X, y + 8, FILE_W, ROW_H - 16, file, role="mint", size=15)
    d.edge(cells[-1], target, src="R", dst="L")
    y += ROW_H + ROW_GAP

d.sticky(
    LABEL_X,
    y + 4,
    FILE_X + FILE_W - LABEL_X,
    62,
    "default 什么情况都认：写在最前面，后面三项永远轮不到。types 也要写在最前：\nTypeScript 先遇到 JS 的路径，会去找那个文件旁边的声明文件。",
    role="note",
    size=14,
)
y += 84
d.legend(
    LABEL_X,
    y,
    [("pending", "不认识这个条件"), ("key", "第一个认得的条件"), ("mint", "落到的文件")],
)
d.footer(LABEL_X, y + 32, "读图：每一行从左往右读，同一个 exports，不同的使用方认得的条件不同，落到的文件也不同。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

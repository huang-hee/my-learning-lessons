"""配图：赋值、浅拷贝、深拷贝之后，名字和字典之间谁指向谁。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "copy-levels")

d = Diagram("改一份，另一份变不变", "defaults = {'model': 'small', 'tools': {'search': True}}", scheme="macaron")

NAME_X, OUTER_X, INNER_X = 210, 400, 650
NAME_W, OUTER_W, INNER_W = 130, 190, 190
CARD_H = 52
BAND_W = INNER_X + INNER_W + 30 - 40
ROW_H = 150

ROWS = [
    ("赋值", "same = defaults", "same", 1, 1),
    ("浅拷贝", "defaults.copy()", "shallow", 2, 1),
    ("深拷贝", "copy.deepcopy(defaults)", "deep", 2, 2),
]

y = 120
for label, sub, other, outers, inners in ROWS:
    d.band(40, y, BAND_W, ROW_H, label, sub, label_w=150)
    top, bottom = y + 16, y + ROW_H - 16 - CARD_H
    middle = y + (ROW_H - CARD_H) / 2
    names = [
        d.box(NAME_X, top, NAME_W, CARD_H, "defaults", "名字", role="peach"),
        d.box(NAME_X, bottom, NAME_W, CARD_H, other, "名字", role="peach"),
    ]
    outer_ys = [middle] if outers == 1 else [top, bottom]
    outer_ids = [
        d.box(OUTER_X, oy, OUTER_W, CARD_H, "外层字典", "'model'、'tools'", role="lav")
        for oy in outer_ys
    ]
    if inners == 1:
        shared = outers == 2
        inner_ids = [
            d.box(
                INNER_X,
                middle,
                INNER_W,
                CARD_H,
                "tools 字典",
                "两边共用" if shared else "{'search': True}",
                role="key" if shared else "mint",
            )
        ]
    else:
        inner_ids = [
            d.box(INNER_X, oy, INNER_W, CARD_H, "tools 字典", "各有一份", role="mint")
            for oy in outer_ys
        ]
    for index, name in enumerate(names):
        d.edge(name, outer_ids[min(index, len(outer_ids) - 1)], src="R", dst="L")
    for index, outer in enumerate(outer_ids):
        d.edge(outer, inner_ids[min(index, len(inner_ids) - 1)], src="R", dst="L")
    y += ROW_H + 16

d.legend(
    40,
    y + 4,
    [("peach", "名字"), ("lav", "外层字典"), ("mint", "tools 字典"), ("key", "两份共用"), ("edge", "指向")],
)
FOOTER = "读图：浅拷贝只复制外层，两份的 tools 指向同一个字典；深拷贝把 tools 也复制了一份。"
d.footer(40, y + 36, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

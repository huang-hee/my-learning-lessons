"""配图：过期闭包怎样让后一片文字覆盖前一片（与 examples/react-closures.mjs 的 ①② 两幕一致）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "stale-closure")

d = Diagram(
    "每来一片，页面上显示什么", "同样收到「一」「二」「三」三片，两种写法的结果", scheme="macaron"
)

COL_X = [270, 520, 770]
COL_W, CARD_H = 220, 80
for x, label in zip(
    COL_X, ["第 1 片「一」到达", "第 2 片「二」到达", "第 3 片「三」到达"], strict=True
):
    d.text(x - 10, 116, COL_W + 20, 24, label, size=16, bold=True, align="center")
d.line(COL_X[0], 148, COL_X[-1] + COL_W, 148, arrow="block", color=d.t.stroke("ext"), width=1)

LANES = [
    (
        "setText(\ntext + piece)",
        "text 来自调用那一刻",
        [
            ("「一」", "「」+「一」", "lav"),
            ("「二」", "「」+「二」，「一」没了", "bad"),
            ("「三」", "「」+「三」，「二」没了", "bad"),
        ],
    ),
    (
        "setText((current)\n=> current + piece)",
        "React 传入最新值",
        [
            ("「一」", "「」+「一」", "lav"),
            ("「一二」", "「一」+「二」", "lav"),
            ("「一二三」", "「一二」+「三」", "ok"),
        ],
    ),
]

y = 170
for lane, sub, cards in LANES:
    d.band(40, y, COL_X[-1] + COL_W + 20 - 40, CARD_H + 40, lane, sub, label_w=210)
    ids = [
        d.box(x, y + 20, COL_W, CARD_H, title, detail, role=role)
        for x, (title, detail, role) in zip(COL_X, cards, strict=True)
    ]
    for a, b in zip(ids, ids[1:], strict=False):
        d.edge(a, b, src="R", dst="L")
    y += CARD_H + 60

d.legend(40, y, [("bad", "前面的文字被覆盖"), ("ok", "完整的回复"), ("edge", "时间先后")])
FOOTER = "读图：卡片的大字是页面上显示的文字，小字是这一片到达时实际做的拼接。"
d.footer(40, y + 32, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

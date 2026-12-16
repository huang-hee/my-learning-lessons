"""配图：移除第一行时，key={index} 和 key={item.id} 分别把每行的 state 交给谁（与判题第 1 条一致）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "key-reuse")

d = Diagram("移除第一行后，备注跟着谁走", "React 按 key 认行：key 相同的行留下原来的 state", scheme="macaron")

BEFORE_X, AFTER_X, W, H = 210, 620, 250, 62
d.text(BEFORE_X, 112, W, 24, "移除前", size=16, bold=True, align="center")
d.text(AFTER_X, 112, W, 24, "移除「需求.md」后", size=16, bold=True, align="center")

LANES = [
    (
        "key={index}",
        "key 是位置",
        [("key 0 · 需求.md", "备注：写清验收标准"), ("key 1 · 截图.png", "备注：报错时的界面"), ("key 2 · 日志.txt", "备注：最近一小时")],
        [("key 0 · 截图.png", "备注：写清验收标准", "bad"), ("key 1 · 日志.txt", "备注：报错时的界面", "bad")],
        [(0, 0), (1, 1)],
        "key 2 没了：「最近一小时」被丢掉",
    ),
    (
        "key={item.id}",
        "key 是这一行自己",
        [("key a · 需求.md", "备注：写清验收标准"), ("key b · 截图.png", "备注：报错时的界面"), ("key c · 日志.txt", "备注：最近一小时")],
        [("key b · 截图.png", "备注：报错时的界面", "ok"), ("key c · 日志.txt", "备注：最近一小时", "ok")],
        [(1, 0), (2, 1)],
        "key a 没了：卸载的正是「需求.md」",
    ),
]

y = 150
for label, sub, before, after, links, gone in LANES:
    lane_h = 3 * (H + 14) + 26
    d.band(40, y, 880, lane_h, label, sub, label_w=150)
    left = [
        d.box(BEFORE_X, y + 14 + i * (H + 14), W, H, title, detail, role="lav")
        for i, (title, detail) in enumerate(before)
    ]
    right = [
        d.box(AFTER_X, y + 14 + i * (H + 14), W, H, title, detail, role=role)
        for i, (title, detail, role) in enumerate(after)
    ]
    center = [y + 14 + i * (H + 14) + H / 2 for i in range(3)]
    for n, (a, b) in enumerate(links):
        # 斜着连的两条线各用一条竖线拐弯，错开位置免得叠在一起
        turn = [] if a == b else [(520 + n * 60, center[a]), (520 + n * 60, center[b])]
        d.edge(left[a], right[b], "复用", src="R", dst="L", points=turn)
    d.sticky(AFTER_X, y + 14 + 2 * (H + 14), W, H, gone, role="note", size=13)
    y += lane_h + 24

d.legend(40, y, [("bad", "备注错位"), ("ok", "备注跟着文件"), ("edge", "React 认作同一行，state 留下")])
d.footer(40, y + 32, "读图：卡片的大字是 key 和文件名，小字是这一行 state 里的备注；箭头连着 React 认作同一行的两张卡片。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

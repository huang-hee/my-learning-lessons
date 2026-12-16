"""配图：虚拟列表只渲染视口和上下缓冲，位置靠前缀和与二分查找算出来。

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
NAME = os.path.join(HERE, "virtual-window")

d = Diagram(
    "虚拟列表：只渲染看得见的几十条",
    "一万条消息，每条估计 80 像素、视口高 600、滚到 8000 时渲染哪些",
    scheme="macaron",
)

X, W = 190, 330
rows = [
    (0, 70, "第 0～95 条", "不渲染，只算高度", "pending"),
    (7680, 64, "第 96～99 条", "上方缓冲（overscan）", "peach"),
    (8000, 150, "第 100～107 条", "视口里看得见的", "lav"),
    (8640, 64, "第 108～111 条", "下方缓冲（overscan）", "peach"),
    (8960, 70, "第 112～9999 条", "不渲染，只算高度", "pending"),
]
y = 130
for offset, h, title, sub, role in rows:
    # 视口里的那段上下多留空，放得下视口的虚线框
    gap = 22 if role == "lav" else 8
    y += gap - 8 if role == "lav" else 0
    if role == "lav":
        d.group(X - 10, y - 10, W + 20, h + 20, None, dashed=True, stroke=d.t.primary)
        d.text(X + W + 24, y + h / 2 - 22, 120, 44, "视口\n高 600", size=14, bold=True, color=d.t.primary)
    d.box(X, y, W, h, title, sub, role=role)
    d.text(30, y - 10, 140, 20, f"{offset}", size=13, color=d.t.muted, align="right")
    y += h + gap
d.text(30, y - 18, 140, 20, "800000", size=13, color=d.t.muted, align="right")
d.text(30, y + 2, 140, 20, "总高度", size=12, color=d.t.muted, align="right")

# 右侧：怎么算
RX = 720
d.table(
    RX,
    130,
    300,
    "前缀和 offsets（举例）",
    [
        "第 0 条：高 80，顶部 0",
        "第 1 条：高 120，顶部 80",
        "第 2 条：高 80，顶部 200",
        "第 3 条：高 200，顶部 280",
        ("……", "muted"),
        ("顶部 = 前面所有高度之和", "pk"),
    ],
    role="mint",
)
first = d.box(RX, 340, 300, 64, "indexAt(8000) = 100", "在 offsets 里二分查找", role="key")
last = d.box(RX, 424, 300, 64, "indexAt(8600) = 107", "滚动位置加视口高度", role="key")
d.box(RX, 508, 300, 64, "渲染 96～111", "前后各多 4 条缓冲", role="lav")

bottom = d.panel(
    40,
    660,
    980,
    "要点",
    [
        "没量过的消息按估计高度算；渲染出来以后量到真实高度，改掉一项，它后面所有项的顶部都要跟着变",
        "每一项按算好的顶部位置绝对定位；最外层撑开总高度，滚动条才和全部渲染时一样长",
        "缓冲让快速滚动时不露白；上方的缓冲第一次量出真实高度时，画面会跳，要靠滚动锚定补偿",
    ],
)
d.legend(40, bottom + 24, [("lav", "渲染并可见"), ("peach", "渲染但在视口外"), ("pending", "不渲染")])
d.footer(40, bottom + 56, "读图：左边是整个列表，数字是每段顶部到列表顶部的距离（像素），虚线框是视口；右边是这些数怎么算出来的。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

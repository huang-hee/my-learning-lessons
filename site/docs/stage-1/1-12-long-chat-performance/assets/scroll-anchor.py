"""配图：视口上方的消息变高时，不补偿画面会跳，补偿后画面不动。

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
NAME = os.path.join(HERE, "scroll-anchor")

d = Diagram(
    "滚动锚定：上方变高，画面不跳",
    "往上滚时，第 98 条第一次被量出真实高度：比估计的 80 高了 40",
    scheme="macaron",
)

TOP = 180
COLS = [
    (40, "① 量之前", "scrollTop = 8000", False, 0),
    (380, "② 量了、不补偿", "scrollTop 还是 8000", True, 0),
    (720, "③ 量了、补偿", "scrollTop += 40，变成 8040", True, 40),
]
ITEM_W = 240

for x, title, sub, grown, shift in COLS:
    d.text(x, 112, 300, 26, title, size=16, bold=True)
    d.text(x, 138, 300, 22, sub, size=13, color=d.t.muted)
    y = TOP
    for index in range(97, 103):
        h = 120 if (grown and index == 98) else 80
        if index == 100:
            role, label = "key", "用户正在读"
        elif index == 98 and grown:
            role, label = "apricot", "高 120（量到的）"
        else:
            role, label = "white", "高 80"
        # 文字靠上放，视口的虚线横穿这一项时不压到字
        d.box(x + 30, y, ITEM_W, h - 6, f"第 {index} 条 · {label}", role=role, size=14,
              extra="verticalAlign=top;spacingTop=8;")
        y += h
    # 视口：从第 100 条原来的位置（量之前）开始，补偿后跟着往下移
    vy = TOP + 3 * 80 + shift
    d.group(x + 16, vy - 3, ITEM_W + 28, 240, None, dashed=True, stroke=d.t.primary)
    d.text(x + ITEM_W + 50, vy + 100, 40, 40, "视\n口", size=13, bold=True, color=d.t.primary)

# 第 ② 列：第 100 条被推到视口里更靠下的位置
d.sticky(380 + 30, TOP + 545, ITEM_W, 64, "第 100 条在屏幕上往下跳了 40，\n用户读到的那一行不见了", role="bad", size=13)
d.sticky(720 + 30, TOP + 545, ITEM_W, 64, "滚动位置跟着下移 40，\n第 100 条还在原来的位置", role="ok", size=13)

bottom = d.panel(
    40,
    TOP + 640,
    960,
    "规则",
    [
        "顶部在视口上沿之上的项变高了多少，scrollTop 就加多少；视口里和视口下面的项变高，不动 scrollTop",
        "同一轮里先量的项已经把后面的位置推下去了，比较时视口上沿要加上这一轮攒下的补偿",
        "补偿在新的总高度写进 DOM 之后再加；贴底时不补偿，直接滚到底",
    ],
)
d.legend(40, bottom + 24, [("key", "用户正在读的消息"), ("apricot", "刚量出真实高度"), ("line-dashed", "视口")])
d.footer(40, bottom + 56, "读图：三列是同一段列表的三个时刻；虚线框是视口，看第 100 条在视口里的位置有没有变。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

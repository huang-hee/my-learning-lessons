"""配图：流里的消息、消费组读到哪里、待确认列表里有什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "group-pending")

d = Diagram("消费组记着两样东西", "读到了哪里，和交出去还没确认的", scheme="macaron")
d.text(40, 104, 500, 26, "流 demo：消息确认以后也不会消失", size=15, bold=True)
names = [("e1", "已确认", "white"), ("e2", "已确认", "white"), ("e3", "甲领走", "apricot"), ("e4", "乙领走", "apricot"), ("e5", "没交出去", "lav"), ("e6", "没交出去", "lav")]
ids = [d.box(40 + i * 130, 138, 118, 58, n, s, role=r) for i, (n, s, r) in enumerate(names)]
d.line(554, 212, 554, 250, arrow="none")
d.text(420, 252, 270, 24, "消费组读到这里（最后交出去的是 e4）", size=14, align="center")

d.group(40, 300, 470, 178, "待确认列表", label_size=15)
XS = [(60, 80), (140, 100), (240, 130), (370, 120)]
for (x, w), s in zip(XS, ["消息", "在谁手里", "多久没动静", "领走过几次"]):
    d.text(x, 336, w, 24, s, size=14, color=d.t.muted, align="center")
p3 = d.box(60, 364, 430, 46, "", role="bad")
p4 = d.box(60, 418, 430, 46, "", role="apricot")
for y, row in [(364, ["e3", "甲", "45 秒", "1 次"]), (418, ["e4", "乙", "0.2 秒", "1 次"])]:
    for (x, w), s in zip(XS, row):
        d.text(x, y, w, 46, s, size=16, align="center")

c = d.box(600, 336, 218, 58, "丙：XCLAIM e3", "只要空闲超过 30 秒的", role="lav")
d.edge(c, p3, src="L", dst="R")
n = d.box(600, 420, 218, 58, "丙：XREADGROUP >", "只给没交出去的：e5", role="lav")
d.text(40, 500, 780, 48, "认领以后，e3 归丙，空闲时间从 0 重新算，次数变成 2。\ne4 还在乙手里做着，空闲不到 30 秒，认领不到。", size=14)
d.text(40, 560, 780, 26, "读图：甲退出以后，新消息的读法永远读不到 e3，只有查待确认列表、再认领，它才有人做。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

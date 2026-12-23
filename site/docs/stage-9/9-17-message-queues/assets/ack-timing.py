"""配图：确认放在哪一步，决定了进程死在中间时会丢还是会重复。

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
NAME = os.path.join(HERE, "ack-timing")

d = Diagram("确认的时机，决定了会丢还是会重复", "三种写法，进程都死在两步之间", scheme="macaron")
COLS = [
    (40, "至多一次", "先确认，再处理", "确认", "写通知", "列表里已经没有它", "丢了：0 条通知", "peach"),
    (310, "至少一次", "先处理，再确认", "写通知", "确认", "还在列表里，再做一遍", "重复：2 条通知", "apricot"),
    (580, "至少一次，加去重", "编号和通知一个事务", "记编号、写通知，一起提交", "确认", "还在列表里，编号已经有了", "跳过：1 条通知", "mint"),
]
for x, name, sub, first, second, after, result, role in COLS:
    d.box(x, 108, 240, 56, name, sub, role="lav")
    a = d.box(x, 194, 240, 46, "领到消息", role="white")
    b = d.box(x, 268, 240, 46, first, role="white")
    c = d.box(x, 388, 240, 46, second, role="white", dashed=True)
    r = d.box(x, 484, 240, 46, after, role="soft", bold=False)
    z = d.box(x, 558, 240, 50, result, role=role)
    d.edge(a, b, src="B", dst="T")
    d.edge(b, c, src="B", dst="T", dashed=True)
    d.edge(r, z, src="B", dst="T")
    d.box(x + 50, 334, 140, 34, "进程退出", role="bad")
    d.text(x, 446, 240, 26, "接手的进程看待确认列表", size=14, align="center", color=d.t.muted)
d.text(40, 626, 780, 26, "读图：虚线框是没来得及做的那一步。右边和中间一样会再投递一次，区别只在第二次什么也不做。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

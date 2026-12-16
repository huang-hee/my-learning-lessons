"""配图：先发的请求后返回时，起始代码和参考答案分别显示什么（与 examples/closures.mjs 的 ⑤ 一致）。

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
NAME = os.path.join(HERE, "request-race")

d = Diagram("先发的请求后返回", "关键词从「a」改成「ag」，两个请求的返回顺序和发出顺序相反", scheme="macaron")

LEFT, LABEL_W = 40, 170
# 四个时刻的横坐标
T = {"t0": 250, "t1": 420, "t2": 610, "t3": 820}
for key, text in (("t0", "发出「a」"), ("t1", "改成「ag」"), ("t2", "「ag」返回"), ("t3", "「a」返回")):
    d.text(T[key] - 60, 112, 120, 22, text, size=15, bold=True, align="center")

ROW_H = 74


LANES = [
    ("请求「a」", "慢：100 毫秒"),
    ("请求「ag」", "快：20 毫秒"),
    ("起始代码", "谁回来就显示谁"),
    ("参考答案", "清理函数里 abort()"),
]
for row, (label, sub) in enumerate(LANES):
    d.band(LEFT, 150 + row * (ROW_H + 16), 920, ROW_H, label, sub, label_w=LABEL_W)
# 时刻的竖线画在分层带上面、卡片下面
for x in T.values():
    d.line(x, 138, x, 150 + len(LANES) * (ROW_H + 16) - 16, color=d.t.border, dashed=True)


def lane(row):
    return 150 + row * (ROW_H + 16) + 12


y = lane(0)
d.box(T["t0"], y, T["t3"] - T["t0"], ROW_H - 24, "进行中", role="lav")
y = lane(1)
d.box(T["t1"], y, T["t2"] - T["t1"], ROW_H - 24, "进行中", role="lav")

y = lane(2)
d.box(T["t2"] - 70, y, 140, ROW_H - 24, "显示「ag」的结果", role="ok", size=14)
d.box(T["t3"] - 70, y, 140, ROW_H - 24, "被「a」覆盖", role="bad", size=14)

y = lane(3)
d.box(T["t1"] - 70, y, 140, ROW_H - 24, "abort「a」", role="key", size=14)
d.box(T["t2"] - 70, y, 140, ROW_H - 24, "显示「ag」的结果", role="ok", size=14)
d.box(T["t3"] - 70, y, 140, ROW_H - 24, "已中断，丢掉", role="mint", size=14)

bottom = d.panel(
    LEFT,
    150 + 4 * (ROW_H + 16) + 14,
    920,
    "为什么两个条件都要",
    [
        "abort() 让 fetch 尽早放弃，省下流量；可是加载函数不一定理会 signal，结果照样会回来",
        "回来时再看一眼 signal.aborted：已经中断的请求，结果一律不写进 state",
    ],
)
d.legend(LEFT, bottom + 24, [("ok", "显示正确的结果"), ("bad", "旧结果盖住新结果"), ("key", "清理函数")])
d.footer(LEFT, bottom + 56, "读图：从左到右是时间，竖虚线是四个时刻；下面两行是两种写法在这些时刻做了什么。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))

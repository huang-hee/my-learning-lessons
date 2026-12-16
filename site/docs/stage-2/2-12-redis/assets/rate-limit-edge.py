"""配图：三种限流算法在窗口边界上的表现。规则都是每秒最多 10 个，第 0.9 秒和第 1.0 秒各来 10 个请求。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rate-limit-edge")

d = LessonDiagram("窗口边界上的突发", "规则都是「每秒最多 10 个」：第 0.9 秒来 10 个请求，第 1.0 秒又来 10 个", scheme="macaron")

X0, PX = 250, 560  # 0.5 秒的横坐标、每秒多少像素
def x(t):
    return X0 + (t - 0.5) * PX

TOP = 150
d.line(x(0.5), TOP + 30, x(1.5), TOP + 30, arrow="block")
for t in (0.5, 0.9, 1.0, 1.5):
    d.line(x(t), TOP + 24, x(t), TOP + 36)
    d.text(x(t) - 40, TOP, 80, 22, f"{t} 秒", size=15, align="center")

rows = [
    ("固定窗口", "按整秒分段计数", [("放行 10", "mint"), ("放行 10", "bad")], "0.1 秒内放行 20 个：\n边界两侧各算一个窗口"),
    ("滑动窗口", "只数最近 1 秒内的", [("放行 10", "mint"), ("拒绝 10", "white")], "任何 1 秒内都不超过 10 个"),
    ("令牌桶", "容量 10，每秒补 10 个", [("放行 10", "mint"), ("放行 1", "soft")], "最多一次突发 10 个，\n之后按每秒 10 个补"),
]
y = TOP + 70
for name, sub, (early, late), note in rows:
    d.box(40, y, 180, 70, name, sub, role="lav")
    d.box(x(0.9) - 76, y + 8, 72, 54, early[0], role=early[1], size=15)
    d.box(x(1.0) + 4, y + 8, 72, 54, late[0], role=late[1], size=15)
    d.box(x(1.0) + 100, y, 300, 70, note, role="white", bold=False, size=15)
    y += 100
d.line(x(1.0), TOP + 50, x(1.0), y - 20, dashed=True)
d.text(x(1.0) - 60, y - 16, 120, 22, "整秒边界", size=15, align="center", color=d.t.muted)
d.footer(40, y + 20, "读图：固定窗口在边界两侧各给一份额度，短时间内能放过两倍；滑动窗口最严；令牌桶允许的突发量就是桶的容量。", w=900)
export(d, NAME)
